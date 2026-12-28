import {createClient} from '../forgestride.mjs'
async function load(url){
  const response=await fetch(url)
  if(!response.ok)throw Error('Cannot load the library')
  return response.arrayBuffer()
}

export async function execute(input,read=load){
  const bytes=await read(new URL('../forgestride.wasm',import.meta.url))
  const repos=input.repos.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  if(!repos.length||repos.length>10||!Number.isInteger(input.budget)||input.budget<1||input.budget>20||
     !Number.isInteger(input.pages)||input.pages<1||input.pages>10)throw Error('Check repositories and request limits.')
  const options={source:bytes}
  if(input.sample){
    let page=0
    options.fetch=async()=>new Response(JSON.stringify(page++?[{id:7,contributions:2},{contributions:1}]:
      [{id:7,contributions:3},{id:8,contributions:4}]))
  }
  const client=await createClient(options)
  const data=await client.contributorReport(repos,{requestBudget:input.budget,maxPages:input.pages})
  const rows=data.accounts.map(x=>({accountId:x.id,contributions:x.contributions}))
  const skipped=data.coverage.filter(c=>c.truncated).map(c=>c.repository)
  const summary=skipped.length?'Partial results for '+skipped.join(', '):'All returned pages included.'
  return {stats:{Accounts:rows.length,Anonymous:data.anonymous,Requests:data.requests},rows,
    report:{source:input.sample?'simulated':'GitHub',...data},
    message:(input.sample?'Simulated preview. ':'GitHub REST response. ')+summary}
}
