import {createClient} from './forgestride.mjs'
const el=id=>document.getElementById(id)
const input=el('input'),output=el('preview'),status=el('status')
const initial=input.value,extra=el('extra'),initialExtra=extra.value
const lib=await createClient()
let sequence=0
async function render(){
 const id=++sequence
 output.replaceChildren()
 status.textContent='Working…'
 try{
  const parts=input.value.trim().split('/')
  if(parts.length!==2||parts.some(x=>!x))throw Error('Use owner/repository')
  const value=[]
  for await(const item of lib.issues(...parts,{state:'open',labels:extra.value||undefined,per_page:20},1))
    value.push({number:item.number,title:item.title,url:item.html_url})
  const summary=value.length+' public issues on this page'
  if(sequence!==id)return
  output.textContent=typeof value==='string'?value:JSON.stringify(value,null,2)
  status.textContent=summary
 }catch(e){if(sequence===id)status.textContent=e.message}
}
el('run').disabled=false
el('run').onclick=render
el('reset').onclick=()=>{
 sequence++
 input.value=initial
 extra.value=initialExtra
 output.replaceChildren()
 status.textContent='Ready'
 status.textContent='Ready for a public GitHub request'
}
status.textContent='Ready for a public GitHub request'
