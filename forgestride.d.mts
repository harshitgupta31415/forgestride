export type Segment = string | number
export type Query = Record<string, Segment | null | undefined>
export type Options = {query?:Query,body?:unknown,etag?:string,signal?:AbortSignal}
export interface Result<T> {
 status:number; data:T; etag:string|null; remaining:string|null; reset:string|null;
 retryAfter:string|null; requestId:string|null; next:string|null; linkPresent:boolean; noStore:boolean
}
export interface Item {id:number; html_url:string; [key:string]:unknown}
export interface Issue extends Item {number:number; title:string; state:string; body:string|null}
export interface Repo extends Item {full_name:string; default_branch:string; stargazers_count:number}
export interface Commit {sha:string; html_url:string; commit:{message:string}; [key:string]:unknown}
export type Contributor = {contributions:number} & (
  {login:string; id:number; html_url:string} |
  {login?:undefined; name?:string; email?:string}
)
export interface Release extends Item {tag_name:string; name:string|null}
export type List<T>=(owner:string,repo:string,query?:Query,maxPages?:number)=>AsyncGenerator<T>
export interface ContributorReport {
  accounts: Array<{id:number; contributions:number}>
  anonymous: number
  requests: number
  coverage: Array<{repository:string; pages:number; truncated:boolean}>
  truncated: boolean
}
export interface ReleaseAsset {
  id:number; name:string; size:number; state:string; browser_download_url:string;
  digest?:string|null; content_type:string; download_count:number
}
export interface PullFile {filename:string; status:string; additions:number; deletions:number; patch?:string}
export interface PullReview {id:number; state:string; user:{login:string}|null; commit_id:string|null}
export interface OpportunityReport {
 tasks:Array<{repository:string;number:number;title:string}>
 requests:number
 incomplete:string[]
}
export interface CheckSummary {
 sha:string
 state:'empty'|'incomplete'|'pending'|'success'|'attention'
 pages:number
 total:number
 runs:Array<{id:number;name:string;status:string;conclusion:string|null}>
}
export interface WorkflowJobs {
 jobs:Array<{id:number;name:string;status:string;conclusion:string|null}>
 pages:number
 total:number
 incomplete:boolean
}
export interface AttemptCursor {scope:string;through:number;attempt:number;page:number;expected:number|null;jobIds?:number[]}
export interface Client {
 attemptPages(owner:string,repo:string,runId:number,options:{through:number;requests?:number;resume?:AttemptCursor;signal?:AbortSignal}):AsyncGenerator<{attempt:number;page:number;total:number;jobs:WorkflowJobs['jobs'];next:AttemptCursor|null}>
 workflowJobs(owner:string,repo:string,runId:number,options?:{maxPages?:number;filter?:'all'|'latest';signal?:AbortSignal}):Promise<WorkflowJobs>
 checkSummary(owner:string,repo:string,sha:string,options?:{maxPages?:number;signal?:AbortSignal}):Promise<CheckSummary>
 opportunities(repositories:readonly string[],options?:{label?:string;requestBudget?:number;signal?:AbortSignal}):Promise<OpportunityReport>
 pullFiles(o:string,r:string,id:number,query?:Query,maxPages?:number):AsyncGenerator<PullFile>
 pullReviews(o:string,r:string,id:number,query?:Query,maxPages?:number):AsyncGenerator<PullReview>
 pullSummary(o:string,r:string,id:number,options?:{maxPages?:number}):Promise<{head:string;base:string;files:PullFile[];reviews:PullReview[];truncated:string[]}>
 release(o:string,r:string,tag?:string|null):Promise<Result<Release>>
 releaseAssets(o:string,r:string,id:number,query?:Query,maxPages?:number):AsyncGenerator<ReleaseAsset>
 getWithRetry<T=unknown>(path:Segment[],options?:{query?:Query;etag?:string;signal?:AbortSignal;maxAttempts?:number;maxWaitSeconds?:number}):Promise<Result<T|null>>
 clearContributorCache():void
 contributorReport(repositories:readonly string[],options?:{requestBudget?:number;maxPages?:number;conditional?:boolean;signal?:AbortSignal}):Promise<ContributorReport>
 request<T=unknown>(method:'GET'|'POST'|'PATCH'|'PUT'|'DELETE',path:Segment[],options?:Options):Promise<Result<T|null>>
 paginate<T=unknown>(path:Segment[],query?:Query,maxPages?:number):AsyncGenerator<T>
 repo(o:string,r:string):Promise<Result<Repo>>
 issue(o:string,r:string,i:number):Promise<Result<Issue>>
 contributors:List<Contributor>
 issues:List<Issue>;pulls:List<Issue>;releases:List<Release>;commits:List<Commit>
 createIssue(o:string,r:string,body:{title:string;body?:string;labels?:string[]}):Promise<Result<Issue>>
 comment(o:string,r:string,i:number,text:string):Promise<Result<Item>>
}
export class GitHubError extends Error {status:number;response:Result<unknown>}
export type Source=URL|string|BufferSource|WebAssembly.Module
export function createClient(options?:{token?:string;source?:Source;fetch?:typeof fetch;timeout?:number;version?:string}):Promise<Client>
export function createForgestride(source?:Source):Promise<{route(path:Segment[],query?:Query):string; next(link:string):string|null; aggregate(pairs:BigUint64Array,slots:number):number[]}>
