// Typed-array adapter for the same Blood exports used by native callers.
export async function createForgestride(source = new URL('./forgestride.wasm', import.meta.url)) {
  if (source instanceof URL || typeof source === 'string') {
    const response = await fetch(source)
    if (!response.ok) throw Error('Failed to load Forgestride: ' + response.status)
    source = await response.arrayBuffer()
  }
  const wasm = await WebAssembly.instantiate(source)
  const e = (wasm.instance ?? wasm).exports
  e.__wasm_call_ctors?.()

  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8',{fatal:true})
  function bytes(text) {
    if (typeof text !== 'string' || !text.isWellFormed()) throw TypeError('Expected valid text')
    return encoder.encode(text)
  }
  function invoke(parts, capacity, evaluate) {
    const size = parts.reduce((n,p)=>n+p.length+1,capacity+1)
    if(size>32*1024*1024) throw RangeError('Input is too large')
    const base=e.blood_alloc(size,16)
    if(!base) throw RangeError('WebAssembly memory unavailable')
    try {
      const args=[]
      let cursor=base
      for(const p of parts) {
        new Uint8Array(e.memory.buffer,cursor,p.length).set(p)
        args.push(cursor,p.length)
        cursor+=p.length+1
      }
      const n=evaluate(args,cursor,capacity)
      if(n<0) throw RangeError('Invalid input or limit exceeded (code '+n+')')
      if(capacity===0) return n
      if(n>capacity) throw RangeError('Invalid output size')
      return decoder.decode(new Uint8Array(e.memory.buffer,cursor,n))
    } finally {e.blood_free(base,size)}
  }
  function component(s) {
    if (typeof s!=='string' && !(typeof s==='number' && Number.isSafeInteger(s))) throw TypeError('Expected text or integer')
    if(/[\u0000-\u001f\u007f]/.test(String(s)))throw TypeError('Unexpected control character')
    return String(s)
  }
  function route(parts,query={}) {
    if(!Array.isArray(parts)||!parts.length) throw TypeError('Expected path segments')
    const fields=parts.map(component)
    for(const [key,value] of Object.entries(query)) {
      if(value==null)continue
      if(key==='per_page'&&(!Number.isInteger(value)||value<1||value>100))throw RangeError('per_page must be 1–100')
      fields.push(component(key),component(value))
    }
    const data=bytes(fields.join('\n'))
    if(data.length>32768)throw RangeError('Route too long')
    return invoke([data],Math.max(1,data.length*3+1),(args,p,n)=>e.fs_route(...args,parts.length,p,n))
  }
  function next(link) {
    if(!link)return null
    const data=bytes(link)
    return invoke([data],data.length,(args,p,n)=>e.fs_next(...args,p,n))||null
  }
  function aggregate(pairs,slots) {
    if(!(pairs instanceof BigUint64Array)||pairs.length%2||pairs.length>200000||
       !Number.isInteger(slots)||slots<1||slots>100001)throw RangeError('Invalid contribution buffer')
    const bytes=pairs.byteLength+8*slots
    const ptr=e.blood_alloc(bytes,16)
    if(!ptr)throw RangeError('Insufficient memory')
    try{
      const out=ptr+pairs.byteLength
      new BigUint64Array(e.memory.buffer,ptr,pairs.length).set(pairs)
      if(e.fs_totals(ptr,pairs.length,out,slots)!==1)throw RangeError('Invalid or overflowing contribution total')
      return Array.from(new BigUint64Array(e.memory.buffer,out,slots),Number)
    }finally{e.blood_free(ptr,bytes)}
  }
  return {route,next,aggregate}
}

export class GitHubError extends Error {
  constructor(response) {
    super('GitHub HTTP '+response.status+': '+(response.data?.message??'Request failed'))
    this.name='GitHubError'
    this.response=response
    this.status=response.status
  }
}

const base='https://api.github.com'
export async function createClient({token,source,fetch:transport=globalThis.fetch,timeout=20000,version='2026-03-10'}={}) {
  if(!Number.isInteger(timeout)||timeout<1||timeout>2147483647)throw RangeError('Invalid timeout in milliseconds')
  if(!source && import.meta.url.startsWith('file:') && typeof process!=='undefined' && process.versions?.node){
    const {readFile}=await import('node:fs/promises')
    source=await readFile(new URL('./forgestride.wasm',import.meta.url))
  }
  const core=await createForgestride(source)
  const headers={'Accept':'application/vnd.github+json','X-GitHub-Api-Version':version}
  if(typeof window==='undefined')headers['User-Agent']='Forgestride/0.1'
  if(token)headers.Authorization='Bearer '+token
  async function send(method,url,{body,etag,signal}={}) {
    const dest=new URL(url)
    if(dest.origin!==base||dest.username||dest.password||dest.hash)throw new TypeError('Expected a GitHub API URL')
    if(!['GET','POST','PUT','PATCH','DELETE'].includes(method))throw new TypeError('Unsupported HTTP method')
    const h={...headers}
    if(etag)h['If-None-Match']=etag
    if(body!==undefined)h['Content-Type']='application/json'
    const deadline=AbortSignal.timeout(timeout)
    const res=await transport(dest.href,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),
      credentials:'omit',redirect:'error',signal:signal?AbortSignal.any([signal,deadline]):deadline})
    const text=await res.text()
    let data=null
    if(text){try{data=JSON.parse(text)}catch{data=text}}
    const get=k=>res.headers.get(k)
    const result={status:res.status,data,etag:get('etag'),remaining:get('x-ratelimit-remaining'),
      reset:get('x-ratelimit-reset'),retryAfter:get('retry-after'),requestId:get('x-github-request-id'),next:null}
    if(!res.ok&&res.status!==304)throw new GitHubError(result)
    result.next=core.next(get('link'))
    result.linkPresent=get('link')!==null
    result.noStore=(get('cache-control')??'').toLowerCase().split(',').some(v=>v.trim()==='no-store')
    return result
  }
  const request=(method,path,options={})=>send(method,base+core.route(path,options.query),options)
  // Retry is deliberately opt-in and restricted to one explicit GET.
  async function getWithRetry(path,{query,etag,signal,maxAttempts=3,maxWaitSeconds=30}={}){
    if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>5||
       !Number.isFinite(maxWaitSeconds)||maxWaitSeconds<0||maxWaitSeconds>300)
      throw RangeError('Use 1–5 attempts and a wait budget of 0–300 seconds')
    const url=base+core.route(path,query)
    let budget=maxWaitSeconds
    for(let attempt=1;;attempt++){
      signal?.throwIfAborted()
      try{return await send('GET',url,{etag,signal})}
      catch(error){
        signal?.throwIfAborted()
        if(!(error instanceof GitHubError)||attempt>=maxAttempts)throw error
        const r=error.response
        if(![403,429,502,503,504].includes(r.status))throw error
        let wait=2**(attempt-1)
        if(r.retryAfter!==null){
          if(!/^[0-9]+$/.test(r.retryAfter))throw error
          wait=Number(r.retryAfter)
        }else if(r.remaining!=='0'&&[403,429].includes(r.status))throw error
        if(r.remaining==='0'){
          if(!r.reset||!/^[0-9]+$/.test(r.reset))throw error
          wait=Math.max(wait,Number(r.reset)-Math.floor(Date.now()/1000))
        }
        if(wait>budget)throw error
        budget-=wait
        await new Promise((resolve,reject)=>{
          const cancel=()=>{clearTimeout(timer);reject(signal.reason)}
          const timer=setTimeout(()=>{
            signal?.removeEventListener('abort',cancel)
            resolve()
          },wait*1000)
          signal?.addEventListener('abort',cancel,{once:true})
        })
      }
    }
  }
  async function* paginate(path,query={},maxPages=20) {
    if(!Number.isSafeInteger(maxPages)||maxPages<1)throw RangeError('Expected positive maxPages')
    let url=base+core.route(path,query)
    const seen=new Set()
    for(let page=0;url&&page<maxPages;page++){
      if(seen.has(url))throw Error('Pagination loop')
      seen.add(url)
      const response=await send('GET',url)
      if(!Array.isArray(response.data))throw TypeError('Expected an array endpoint')
      yield* response.data
      url=response.next
    }
  }
  const path=(o,r,...rest)=>['repos',o,r,...rest]
  const list=resource=>(o,r,query={},maxPages=20)=>paginate(path(o,r,resource),query,maxPages)
  // Never share validators or response data across clients. A successful refresh
  // replaces the entire previous snapshot, including stale pagination tails.
  let snapshot=new Map(),generation=0
  function clearContributorCache(){
    generation++
    snapshot=new Map()
  }
  async function contributorReport(repositories,{requestBudget=20,maxPages=5,conditional=false,signal}={}){
    if(typeof conditional!=='boolean')throw TypeError('Expected a boolean conditional option')
    if(!Array.isArray(repositories)||!repositories.length||repositories.length>1000||
       ![requestBudget,maxPages].every(n=>Number.isInteger(n)&&n>0&&n<=1000))
      throw RangeError('Use 1–1000 repositories, requests and pages')
    const names=new Set()
    const targets=Array.from(repositories,repository=>{
      if(typeof repository!=='string'||!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository)||
         repository.length>256||names.has(repository.toLowerCase()))throw TypeError('Expected distinct owner/repo names')
      names.add(repository.toLowerCase())
      return [repository,base+core.route(path(...repository.split('/'),'contributors'),{anon:1,per_page:100})]
    })
    const previous=conditional?snapshot:null,pending=new Map()
    const ticket=conditional?++generation:0
    const slots=new Map(),pairs=[],coverage=[]
    let requests=0
    for(const [repository,first] of targets){
      let url=first,pages=0
      const seen=new Set(),ids=new Set()
      while(url&&requests<requestBudget&&pages<maxPages){
        if(seen.has(url))throw Error('Pagination loop')
        seen.add(url)
        const cached=previous?.get(url)
        const response=await send('GET',url,{signal,etag:cached?.etag})
        requests++
        pages++
        const reuse=response.status===304
        if(reuse&&!cached)throw Error('304 without cached contributor page')
        const rows=reuse?cached.rows:response.status===204?[]:response.data
        const next=reuse&&!response.linkPresent?cached.next:response.next
        const etag=response.etag||(reuse?cached.etag:null)
        if(!Array.isArray(rows)||rows.length>100)throw TypeError('Invalid contributor page')
        for(const item of rows){
          if(!Number.isSafeInteger(item?.contributions)||item.contributions<0)
            throw TypeError('Invalid contribution count')
          let slot=0
          if(item.id!=null){
            if(!Number.isSafeInteger(item.id)||item.id<1||ids.has(item.id))throw TypeError('Invalid or repeated account ID')
            ids.add(item.id)
            if(!slots.has(item.id))slots.set(item.id,slots.size+1)
            slot=slots.get(item.id)
          }else if(item.login!=null)throw TypeError('Missing account ID')
          pairs.push(BigInt(slot),BigInt(item.contributions))
        }
        if(conditional&&etag&&!response.noStore&&etag.length<=1024){
          pending.set(url,{etag,next,rows:rows.map(({id,contributions})=>({id,contributions}))})
        }
        url=next
      }
      coverage.push({repository,pages,truncated:Boolean(url)})
    }
    const totals=core.aggregate(BigUint64Array.from(pairs),slots.size+1)
    const accounts=Array.from(slots,([id,slot])=>({id,contributions:totals[slot]}))
    accounts.sort((a,b)=>b.contributions-a.contributions||a.id-b.id)
    if(conditional&&ticket===generation)snapshot=pending
    return {accounts,anonymous:totals[0],requests,coverage,truncated:coverage.some(r=>r.truncated)}
  }
  return {


    request,getWithRetry,paginate,contributorReport,clearContributorCache,


    async *attemptPages(owner,repo,runId,{through,requests=10,resume,signal}={}){
      const positive=n=>Number.isSafeInteger(n)&&n>0
      if(!positive(runId)||!positive(through)||!positive(requests)||requests>100)
        throw RangeError('Invalid run, final attempt or request budget')
      const scope=core.route(path(owner,repo,'actions','runs',runId))
      if(resume!==undefined&&(!resume||resume.scope!==scope||resume.through!==through||
        !positive(resume.attempt)||resume.attempt>through||!positive(resume.page)))
        throw TypeError('Cursor does not belong to this run')
      let attempt=resume?.attempt??1,page=resume?.page??1
      let expected=resume?.expected??null
      if(page===1 ? expected!==null : !positive(expected)||(page-1)*100>=expected)
        throw TypeError('Invalid checkpoint total')
      const prior=resume?.jobIds
      if(prior!==undefined&&(!Array.isArray(prior)||prior.length!==(page-1)*100||
          prior.length>100000||!prior.every(positive)||new Set(prior).size!==prior.length))
        throw TypeError('Invalid checkpoint jobs')
      const seen=new Set(prior)
      // Legacy mid-attempt cursors cannot attest to IDs on earlier pages.
      let tracked=page===1||prior!==undefined
      for(let used=0;used<requests&&attempt<=through;used++){
        const res=await request('GET',path(owner,repo,'actions','runs',runId,'attempts',attempt,'jobs'),
          {query:{page,per_page:100},signal})
        const {total_count:total,jobs}=res.data??{}
        if(!Number.isSafeInteger(total)||total<0||!Array.isArray(jobs)||jobs.length>100||
           (expected!==null&&total!==expected))throw Error('Invalid or changed attempt. Restart this attempt.')
        const items=jobs.map(row=>{
          if(!positive(row?.id)||row.run_id!==runId||row.run_attempt!==attempt||typeof row.name!=='string'||
            typeof row.status!=='string'||!(row.conclusion===null||typeof row.conclusion==='string')||seen.has(row.id))
            throw Error('Invalid or duplicate job')
          seen.add(row.id)
          return {id:row.id,name:row.name,status:row.status,conclusion:row.conclusion}
        })
        if(!res.next&&(page-1)*100+items.length!==total||res.next&&(items.length!==100||page*100>=total))
          throw Error('Incomplete attempt. Restart this attempt.')
        const next=res.next?{scope,through,attempt,page:page+1,expected:total}:
          attempt<through?{scope,through,attempt:attempt+1,page:1,expected:null}:null
        if(next&&res.next&&tracked){
          if(seen.size>100000)throw RangeError('Attempt exceeds checkpoint capacity')
          next.jobIds=[...seen]
        }
        yield {attempt,page,total,jobs:items,next:next&&{...next}}
        if(!res.next){seen.clear();tracked=true}
        if(!next)return
        ;({attempt,page,expected}=next)
      }
    },
    async workflowJobs(owner,repo,runId,{maxPages=10,filter='latest',signal}={}){
      if(!Number.isSafeInteger(runId)||runId<1||!Number.isSafeInteger(maxPages)||
         maxPages<1||maxPages>100||!['latest','all'].includes(filter))
        throw RangeError('Invalid run ID, page limit or filter')
      const jobs=[],seen=new Set()
      let total,pages=0,more=true,changed=false
      while(more&&pages<maxPages){
        const res=await request('GET',path(owner,repo,'actions','runs',runId,'jobs'),
          {query:{filter,page:++pages,per_page:100},signal})
        const data=res.data
        if(!Number.isSafeInteger(data?.total_count)||data.total_count<0||
           !Array.isArray(data.jobs)||data.jobs.length>100)throw TypeError('Malformed jobs page')
        total??=data.total_count
        if(total!==data.total_count)changed=true
        for(const row of data.jobs){
          if(!Number.isSafeInteger(row?.id)||row.id<1||row.run_id!==runId||
             typeof row.name!=='string'||typeof row.status!=='string'||
             !(row.conclusion===null||typeof row.conclusion==='string'))throw TypeError('Malformed job')
          if(seen.has(row.id)){changed=true;continue}
          seen.add(row.id)
          const {id,name,status,conclusion}=row
          jobs.push({id,name,status,conclusion})
        }
        more=Boolean(res.next)
      }
      return {jobs,pages,total,incomplete:more||changed||jobs.length!==total}
    },
    async checkSummary(owner,repo,sha,{maxPages=10,signal}={}){
      if(typeof sha!=='string'||!/^[a-f0-9]{40}$/i.test(sha)||
        !Number.isInteger(maxPages)||maxPages<1||maxPages>100)
        throw RangeError('Expected a full commit SHA and a page limit of 1–100')
      const runs=[],seen=new Set()
      let total,pages=0,next=true,changed=false
      while(next&&pages<maxPages){
        const page=await request('GET',path(owner,repo,'commits',sha,'check-runs'),
          {query:{filter:'latest',page:++pages,per_page:100},signal})
        const data=page.data
        if(!Number.isSafeInteger(data?.total_count)||data.total_count<0||!Array.isArray(data.check_runs))
          throw TypeError('Invalid check run response')
        total??=data.total_count
        if(total!==data.total_count)changed=true
        for(const item of data.check_runs){
          if(!Number.isSafeInteger(item.id)||item.id<1||item.head_sha!==sha.toLowerCase()||
             typeof item.name!=='string'||typeof item.status!=='string'||
             !(item.conclusion===null||typeof item.conclusion==='string'))
            throw TypeError('Malformed check run or wrong commit')
          if(seen.has(item.id)){changed=true;continue}
          seen.add(item.id)
          runs.push({id:item.id,name:item.name,status:item.status,conclusion:item.conclusion})
        }
        next=Boolean(page.next)
      }
      const incomplete=changed||next||runs.length!==total
      const state=incomplete?'incomplete':!runs.length?'empty':
        runs.some(r=>r.status!=='completed')?'pending':
        runs.every(r=>r.conclusion==='success')?'success':'attention'
      return {sha:sha.toLowerCase(),state,pages,total,runs}
    },
    async opportunities(repositories,{label='good first issue',requestBudget=20,signal}={}){
      if(!Array.isArray(repositories)||!repositories.length||repositories.length>1000||
         typeof label!=='string'||!label.trim()||label.includes(',')||
         !Number.isInteger(requestBudget)||requestBudget<1||requestBudget>1000)
        throw RangeError('Invalid repository list, label or budget')
      const seen=new Set(),tasks=[],pending=Array.from(repositories,name=>{
        if(typeof name!=='string'||!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(name)||
           name.length>256||seen.has(name.toLowerCase()))throw TypeError('Expected distinct owner/repo names')
        seen.add(name.toLowerCase())
        return {name,url:base+core.route(path(...name.split('/'),'issues'),
          {state:'open',labels:label,per_page:100}),visited:new Set()}
      })
      const ids=new Set()
      let requests=0
      while(pending.length&&requests<requestBudget){
        const entry=pending.shift()
        if(entry.visited.has(entry.url))throw Error('Pagination loop')
        entry.visited.add(entry.url)
        const result=await send('GET',entry.url,{signal})
        requests++
        if(!Array.isArray(result.data))throw TypeError('Expected issue list')
        for(const item of result.data){
          if(item.pull_request||item.state!=='open'||!Array.isArray(item.assignees)||item.assignees.length)continue
          if(!Number.isSafeInteger(item.number)||item.number<1||typeof item.title!=='string')
            throw TypeError('Malformed issue')
          const key=entry.name+'#'+item.number
          if(ids.has(key))continue
          ids.add(key)
          tasks.push({repository:entry.name,number:item.number,title:item.title})
        }
        if(result.next){entry.url=result.next;pending.push(entry)}
      }
      return {tasks,requests,incomplete:pending.map(entry=>entry.name)}
    },
    repo:(o,r)=>request('GET',path(o,r)),
    issue:(o,r,i)=>request('GET',path(o,r,'issues',i)),
    async *issues(o,r,query={},maxPages=20){
      for await(const item of list('issues')(o,r,query,maxPages))if(!item.pull_request)yield item
    },
    pullFiles(o,r,id,query={},maxPages=20){
      if(!Number.isSafeInteger(id)||id<1)throw RangeError('Invalid PR number')
      return paginate(path(o,r,'pulls',id,'files'),query,maxPages)
    },
    pullReviews(o,r,id,query={},maxPages=20){
      if(!Number.isSafeInteger(id)||id<1)throw RangeError('Invalid PR number')
      return paginate(path(o,r,'pulls',id,'reviews'),query,maxPages)
    },
    async pullSummary(o,r,id,{maxPages=20}={}){
      if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(maxPages)||maxPages<1)
        throw RangeError('Invalid PR number or page limit')
      const route=path(o,r,'pulls',id)
      const before=(await request('GET',route)).data
      const files=[],reviews=[],truncated=[]
      for(const [resource,items] of [['files',files],['reviews',reviews]]){
        for(let page=1;page<=maxPages;page++){
          const res=await request('GET',[...route,resource],{query:{per_page:100,page}})
          if(!Array.isArray(res.data))throw TypeError('Expected an array')
          items.push(...res.data)
          if(!res.next)break
          if(page===maxPages)truncated.push(resource)
        }
      }
      const after=(await request('GET',route)).data
      if(!before.head?.sha||!before.base?.sha||before.head.sha!==after.head?.sha||
        before.base.sha!==after.base?.sha)throw Error('Pull request changed during read')
      if(after.changed_files!==files.length&&!truncated.includes('files'))truncated.push('files')
      return {head:after.head.sha,base:after.base.sha,files,reviews,truncated}
    },
    release(o,r,tag=null){
      if(tag!==null&&(typeof tag!=='string'||!tag.trim()))throw TypeError('Expected a release tag')
      return request('GET',path(o,r,'releases',...(tag===null?['latest']:['tags',tag])))
    },
    releaseAssets(o,r,id,query={},maxPages=20){
      if(!Number.isSafeInteger(id)||id<1)throw RangeError('Expected a positive release ID')
      return paginate(path(o,r,'releases',id,'assets'),query,maxPages)
    },
    contributors:list('contributors'), pulls:list('pulls'), releases:list('releases'), commits:list('commits'),
    createIssue:(o,r,body)=>request('POST',path(o,r,'issues'),{body}),
    comment:(o,r,i,text)=>request('POST',path(o,r,'issues',i,'comments'),{body:{body:text}})
  }
}
