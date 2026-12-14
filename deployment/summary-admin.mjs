// Run INSIDE the gateway container. Nothing secret is echoed or put in shell arguments.
const base='http://127.0.0.1:8080';
const action=process.argv[2];
if(!['enroll','status'].includes(action)){console.error('Usage: node summary-admin.mjs enroll|status');process.exit(2);}
const token=process.env.ADMIN_TOKEN;
if(!token||token.length<32){console.error('Missing private ADMIN_TOKEN');process.exit(2);}
const response=await fetch(base+(action==='enroll'?'/summary/enroll':'/summary/enrollment'),{method:action==='enroll'?'POST':'GET',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
if(!response.ok){console.error('Management request refused:',response.status);process.exit(1);}
const result=await response.json();
if(action==='enroll')console.log('/belong enroll '+result.code);
else if(result.consent_command)console.log(result.consent_command);
else console.log('Pending:',result.pending===true);
