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
  return {route,next}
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
    return result
  }
  const request=(method,path,options={})=>send(method,base+core.route(path,options.query),options)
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
  return {
    request,paginate,
    repo:(o,r)=>request('GET',path(o,r)),
    issue:(o,r,i)=>request('GET',path(o,r,'issues',i)),
    async *issues(o,r,query={},maxPages=20){
      for await(const item of list('issues')(o,r,query,maxPages))if(!item.pull_request)yield item
    },
    pulls:list('pulls'), releases:list('releases'), commits:list('commits'),
    createIssue:(o,r,body)=>request('POST',path(o,r,'issues'),{body}),
    comment:(o,r,i,text)=>request('POST',path(o,r,'issues',i,'comments'),{body:{body:text}})
  }
}
