export type Segment = string | number
export type Query = Record<string, Segment | null | undefined>
export type Options = {query?:Query,body?:unknown,etag?:string,signal?:AbortSignal}
export interface Result<T> {
 status:number; data:T; etag:string|null; remaining:string|null; reset:string|null;
 retryAfter:string|null; requestId:string|null; next:string|null
}
export interface Item {id:number; html_url:string; [key:string]:unknown}
export interface Issue extends Item {number:number; title:string; state:string; body:string|null}
export interface Repo extends Item {full_name:string; default_branch:string; stargazers_count:number}
export interface Commit {sha:string; html_url:string; commit:{message:string}; [key:string]:unknown}
export interface Release extends Item {tag_name:string; name:string|null}
export type List<T>=(owner:string,repo:string,query?:Query,maxPages?:number)=>AsyncGenerator<T>
export interface Client {
 request<T=unknown>(method:'GET'|'POST'|'PATCH'|'PUT'|'DELETE',path:Segment[],options?:Options):Promise<Result<T|null>>
 paginate<T=unknown>(path:Segment[],query?:Query,maxPages?:number):AsyncGenerator<T>
 repo(o:string,r:string):Promise<Result<Repo>>
 issue(o:string,r:string,i:number):Promise<Result<Issue>>
 issues:List<Issue>;pulls:List<Issue>;releases:List<Release>;commits:List<Commit>
 createIssue(o:string,r:string,body:{title:string;body?:string;labels?:string[]}):Promise<Result<Issue>>
 comment(o:string,r:string,i:number,text:string):Promise<Result<Item>>
}
export class GitHubError extends Error {status:number;response:Result<unknown>}
export type Source=URL|string|BufferSource|WebAssembly.Module
export function createClient(options?:{token?:string;source?:Source;fetch?:typeof fetch;timeout?:number;version?:string}):Promise<Client>
export function createForgestride(source?:Source):Promise<{route(path:Segment[],query?:Query):string; next(link:string):string|null}>
