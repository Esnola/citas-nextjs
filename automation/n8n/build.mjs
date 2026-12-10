import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const shared = readFileSync(path.join(dir, 'protocol.js.txt'), 'utf8');
const conversationShared = readFileSync(path.join(dir, 'conversations.js.txt'), 'utf8');
const conversationCode = (name, js) => code(name, conversationShared + '\nconst cp = conversationProtocol(require(\'crypto\'), p);\n' + js);
const code = (name, js) => ({
  id: name, name, type: 'n8n-nodes-base.code', typeVersion: 2,
  parameters: { jsCode: `${shared}\nconst p = protocol(require('crypto'));\n${js}` },
});
const http = (name, provider = false) => ({
  id: name, name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2,
  retryOnFail: !provider, maxTries: 3, waitBetweenTries: 1000,
  ...(provider ? { onError: 'continueRegularOutput' } : {}),
  parameters: {
    method: 'POST', url: '={{ $env.CITAS_INTERNAL_BASE_URL + $json.path }}',
    sendHeaders: true, specifyHeaders: 'json', jsonHeaders: '={{ JSON.stringify($json.headers) }}',
    sendBody: true, contentType: 'raw', rawContentType: 'application/json', body: '={{ $json.raw }}',
    options: { timeout: 15000, redirect: { redirect: { followRedirects: false } },
      response: { response: { fullResponse: true, responseFormat: 'json' } } },
  },
});
const webhook = (name, route) => ({
  id: name, name, type: 'n8n-nodes-base.webhook', typeVersion: 2,
  parameters: { httpMethod: 'POST', path: route, responseMode: 'responseNode', options: { rawBody: true } },
  webhookId: `citas-phase3-${route}`,
});
const respond = {
  id: 'Respond', name: 'Respond', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4,
  parameters: { respondWith: 'json', responseBody: '{"received":true}', options: { responseCode: 200 } },
};
const iff = (name, expression) => ({
  id: name, name, type: 'n8n-nodes-base.if', typeVersion: 2.2,
  parameters: { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 },
    conditions: [{ id: name, leftValue: expression, rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }],
    combinator: 'and' }, options: {} },
});
function workflow(id, name, nodes, edges) {
  const connections = {};
  for (const [from, to, output = 0] of edges) {
    connections[from] ??= { main: [] };
    connections[from].main[output] ??= [];
    connections[from].main[output].push({ node: to, type: 'main', index: 0 });
  }
  // n8n requires explicit empty branches.
  for (const n of nodes) if (n.type === 'n8n-nodes-base.if') {
    connections[n.name] ??= { main: [] };
    for (let i = 0; i < 2; i++) connections[n.name].main[i] ??= [];
  }
  return { id, name, active: false, nodes: nodes.map((n, i) => ({ ...n, position: [i * 260, 0] })),
    connections, settings: { executionOrder: 'v1', timezone: 'Europe/Madrid',
      errorWorkflow: 'citas-phase3-alerts', saveDataSuccessExecution: 'none',
      saveDataErrorExecution: 'none', saveManualExecutions: false, executionTimeout: 120 },
    pinData: {}, tags: [] };
}
const prepare = code('Prepare dispatch', `
const input = $input.first();
let raw;
if (input.binary?.data) raw = await this.helpers.getBinaryDataBuffer(0, 'data');
else if (Buffer.isBuffer(input.json.body)) raw = input.json.body;
else if (input.json.body?.type === 'Buffer' && Array.isArray(input.json.body.data)) raw = Buffer.from(input.json.body.data);
else if (typeof input.json.body === 'string') raw = Buffer.from(input.json.body, 'utf8');
else throw new Error('RAW_BODY_REQUIRED');
const d = p.dispatch(p.verify(raw, input.json.headers, '/webhook/citas-dispatch', $env.CITAS_NEXT_TO_N8N_HMAC_SECRET));
if (!/^https:\\/\\/[^/?#]+$/.test($env.CITAS_INTERNAL_BASE_URL || '')) throw new Error('INTERNAL_HTTPS_ORIGIN_REQUIRED');
if (d.rendered && d.kind !== 'conversation_reply' && $env.CITAS_MESSAGE_TEMPLATES_ENABLED !== 'true') throw new Error('MESSAGE_TEMPLATES_GATE_CLOSED');
if (d.kind === 'conversation_reply' && $env.CITAS_CONVERSATION_REPLIES_ENABLED !== 'true') throw new Error('CONVERSATION_REPLIES_GATE_CLOSED');
// SMTP evidence is channel-specific: it must not block an approved WhatsApp dispatch.
if (d.channel === 'email') {
  if ($env.CITAS_SMTP_15S_VERIFIED !== 'true') throw new Error('SMTP_15S_GATE_CLOSED');
  if (!p.validEmail($env.CITAS_SMTP_FROM)) throw new Error('SMTP_FROM_REQUIRED');
}
return [{json:{d,wawp:d.channel==='whatsapp'?p.wawp(d):null,...p.authorize(d,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}}];`);
const auth = http('Authorize');
const whatsappLegacyGuard = {
  id:'WhatsApp legacy flag',name:'WhatsApp legacy flag',type:'n8n-nodes-base.code',typeVersion:2,
  parameters:{jsCode:"if ($input.first().json.d.channel === 'whatsapp' && $env.CITAS_WHATSAPP_DISPATCH_ENABLED !== 'true') throw new Error('N8N_WHATSAPP_DISPATCH_DISABLED');\nreturn $input.all();"},
};
auth.retryOnFail = false;
auth.onError = 'continueRegularOutput';
const email = {
  id: 'Email native', name: 'Email native', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, disabled: true,
  retryOnFail: false, onError: 'continueRegularOutput',
  parameters: { fromEmail: '={{ $env.CITAS_SMTP_FROM }}',
    toEmail: "={{ $('Prepare dispatch').first().json.d.recipient }}",
    subject: "={{ $('Prepare dispatch').first().json.d.subject }}", emailFormat: 'text',
    text: "={{ $('Prepare dispatch').first().json.d.message }}", options: { appendAttribution: false } },
  // Intentionally unconfigured: a nonexistent placeholder credential blocks publishing
  // the entire workflow in n8n 2.49.5, including the independently gated WhatsApp path.
  // The node is also disabled because publication validates required SMTP credentials.
};
const wawp = http('Wawp one call', true);
wawp.parameters = {
  ...wawp.parameters, url: "={{ 'https://api.wawp.net' + $('Prepare dispatch').first().json.wawp.path }}",
  authentication: 'genericCredentialType', genericAuthType: 'httpCustomAuth',
  sendHeaders: false, sendBody: true, contentType: 'json', specifyBody: 'json',
  jsonBody: "={{ $('Prepare dispatch').first().json.wawp.body }}",
};
// Raw body is a string: n8n 2.49.5 spreads it into character keys when merging Custom Auth.
// JSON body is parsed into an object before credential.body is merged (no secret in Code nodes).
delete wawp.parameters.body;
delete wawp.parameters.rawContentType;
wawp.credentials = { httpCustomAuth: { id: 'CONFIGURE_WAWP_CREDENTIAL', name: 'Wawp body auth (configure)' } };
const emailResult = code('Email result', `return [{json:p.result($('Prepare dispatch').first().json.d,'smtp',$input.first().json,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`);
const wawpResult = code('Wawp result', `return [{json:p.result($('Prepare dispatch').first().json.d,'wawp',$input.first().json,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`);
const dispatch = workflow('citas-phase3-dispatch', 'Citas | Dispatch (Fase3)', [
  webhook('Dispatch webhook', 'citas-dispatch'), prepare, whatsappLegacyGuard, auth,
  iff('Send permitted', "={{ !$json.error && $json.statusCode === 200 && $json.body?.decision === 'send' }}"),
  iff('Email channel', "={{ $('Prepare dispatch').first().json.d.channel === 'email' }}"),
  email, wawp, emailResult, wawpResult, http('Result callback'), respond,
], [
  ['Dispatch webhook','Prepare dispatch'], ['Prepare dispatch','WhatsApp legacy flag'], ['WhatsApp legacy flag','Authorize'], ['Authorize','Send permitted'],
  ['Send permitted','Email channel',0], ['Send permitted','Respond',1],
  ['Email channel','Email native',0], ['Email channel','Wawp one call',1],
  ['Email native','Email result'], ['Wawp one call','Wawp result'],
  ['Email result','Result callback'], ['Wawp result','Result callback'], ['Result callback','Respond'],
]);
const inbound = workflow('citas-phase3-inbound', 'Citas | Inbound + ACK (CLOSED)', [
  webhook('Wawp origin webhook', 'citas-wawp-closed'),
  code('Origin guard CLOSED', `// n8n-to-Next HMAC does not authenticate Wawp. No env bypass.
throw new Error('WAWP_ORIGIN_GUARD_NOT_CONFIGURED');`),

  conversationCode('Normalize incoming message (unreachable)', `
const value = cp.webhook($('Wawp origin webhook').first().json.body, $env.CITAS_WAWP_EXPECTED_SESSION);
return [{json:p.request('/api/internal/whatsapp/inbound',value,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`),
  http('Inbound callback'), respond,
], [['Wawp origin webhook','Origin guard CLOSED'],
    ['Origin guard CLOSED','Normalize incoming message (unreachable)'],
    ['Normalize incoming message (unreachable)','Inbound callback'], ['Inbound callback','Respond']]);
const digest = workflow('citas-phase3-digest', 'Citas | Daily digest request', [
  { id: '08 Madrid', name: '08 Madrid', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
    parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 0 8 * * *' }] } } },
  code('Prepare digest', `
const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
return [{json:p.request('/api/internal/digest',{eventId:'digest:'+date,clinicLocalDate:date},$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`),
  http('Digest callback'),
], [['08 Madrid','Prepare digest'], ['Prepare digest','Digest callback']]);
const alerts = workflow('citas-phase3-alerts', 'Citas | Error alerts (no recursion)', [
  { id: 'Error trigger', name: 'Error trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, parameters: {} },
  code('Prepare minimal incident', `
const e = $input.first().json;
const wid = String(e.workflow?.id || '');
if (wid === 'citas-phase3-alerts') return [];
const executionId = String(e.execution?.id || e.trigger?.executionId || '');
if (!/^[A-Za-z0-9_-]{1,100}$/.test(executionId)) throw new Error('STABLE_EXECUTION_ID_REQUIRED');
// Never forward raw error text, stack, execution URLs, recipient or payload.
return [{json:p.request('/api/internal/system-alerts',{eventId:'n8n-workflow-error:'+executionId,incidentCode:'workflow_failed'},$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`),
  http('Incident callback'),
], [['Error trigger','Prepare minimal incident'], ['Prepare minimal incident','Incident callback']]);

// Bounded, explicitly paged reads. No API call is made until both documentary
// gaps (envelope/schema and credential-query redaction) have been accredited.
const syncHook = webhook('Sync request webhook', 'citas-conversations-sync');
syncHook.parameters.responseMode = 'onReceived';
syncHook.parameters.options.responseCode = 202;
function wawpRead(name, endpoint, query) {
  const n = http(name, true);
  n.parameters = {method:'GET',url:'https://api.wawp.net'+endpoint,
    authentication:'genericCredentialType',genericAuthType:'httpCustomAuth',
    sendQuery:true,specifyQuery:'json',jsonQuery:query,
    options:{timeout:15000,redirect:{redirect:{followRedirects:false}},
      response:{response:{fullResponse:true,responseFormat:'json'}}}};
  // Separate Custom Auth: query {instance_id,access_token}; not the send body credential.
  // No values, query credentials or provider URLs enter Next or source control.
  n.credentials={httpCustomAuth:{id:'CONFIGURE_WAWP_READ_CREDENTIAL',name:'Wawp read query auth (configure after log redaction)'}};
  return n;
}
const sync = workflow('citas-phase4-conversations-sync','Citas | Conversations sync (CLOSED)',[
  syncHook,
  conversationCode('Prepare sync request', `
const input=$input.first(); let raw;
if(input.binary?.data) raw=await this.helpers.getBinaryDataBuffer(0,'data');
else if(Buffer.isBuffer(input.json.body)) raw=input.json.body;
else if(input.json.body?.type==='Buffer' && Array.isArray(input.json.body.data)) raw=Buffer.from(input.json.body.data);
else if(typeof input.json.body==='string') raw=Buffer.from(input.json.body,'utf8');
else throw new Error('RAW_BODY_REQUIRED');
const d=p.verify(raw,input.json.headers,'/webhook/citas-conversations-sync',$env.CITAS_NEXT_TO_N8N_HMAC_SECRET);
if($env.CITAS_CONVERSATIONS_SYNC_ENABLED!=='true' || $env.CITAS_WAWP_SYNC_SCHEMA_VERIFIED!=='true' ||
   $env.CITAS_WAWP_READ_QUERY_REDACTION_VERIFIED!=='true') throw new Error('CONVERSATIONS_SYNC_GATE_CLOSED');
const internal=new URL($env.CITAS_INTERNAL_BASE_URL||'http://invalid.local'); if(internal.protocol!=='https:' || internal.origin!==$env.CITAS_INTERNAL_BASE_URL) throw new Error('INTERNAL_HTTPS_ORIGIN_REQUIRED');
if(!/^[a-f0-9-]{36}$/.test(d.requestId)|| !Number.isSafeInteger(d.chatOffset)|| d.chatOffset<0 ||
   !Number.isSafeInteger(d.messageOffset)|| d.messageOffset<0) throw new Error('INVALID_SYNC_REQUEST');
return [{json:d}];`),
  wawpRead('Read Wawp chat page','/v2/chats',"={{ JSON.stringify({limit:20,offset:$('Prepare sync request').first().json.chatOffset,sortBy:'id',sortOrder:'ASC'}) }}"),
  conversationCode('Prepare chat jobs', `
const r=$input.first().json;
if(r.error || r.statusCode!==200) throw new Error('WAWP_CHAT_READ_FAILED');
const chats=cp.list(r.body,$env.CITAS_WAWP_CHATS_ARRAY_PATH);
if(chats.length>20) throw new Error('WAWP_CHAT_PAGE_EXCEEDED');
const jobs=chats.map(c=>typeof c.id==='string'?c.id:c.id?._serialized).filter(cp.jid);
if(new Set(jobs).size!==jobs.length) throw new Error('WAWP_DUPLICATE_CHAT');
return jobs.length?jobs.map(chatId=>({json:{chatId}})):[{json:{empty:true}}];`),
  iff('Chat page not empty', '={{ !$json.empty }}'),
  wawpRead('Read Wawp message page','/v2/chats/messages',"={{ JSON.stringify({chatId:$json.chatId,limit:20,offset:$('Prepare sync request').first().json.messageOffset,downloadMedia:false}) }}"),
  conversationCode('Normalize history page', `
const output=[];
for(const [i,item] of $input.all().entries()) {
 const r=item.json;
 if(r.error || r.statusCode!==200) throw new Error('WAWP_MESSAGE_READ_FAILED');
 const chatId=$('Prepare chat jobs').itemMatching(i).json.chatId;
 const messages=cp.list(r.body,$env.CITAS_WAWP_MESSAGES_ARRAY_PATH);
 if(messages.length>20) throw new Error('WAWP_MESSAGE_PAGE_EXCEEDED');
 const requestId=$('Prepare sync request').first().json.requestId;
 let group=[];
 const emit=()=>{output.push({json:cp.batch(requestId,group,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET),pairedItem:{item:i}});group=[];};
 for(const m of messages) {
  const normalized=cp.normalize(m,chatId);
  if(Buffer.byteLength(JSON.stringify(normalized))>13000) throw new Error('WAWP_SINGLE_MESSAGE_TOO_LARGE');
  if(Buffer.byteLength(JSON.stringify([...group,normalized]))>14000)emit();
  group.push(normalized);
 }
 if(group.length || !messages.length)emit();
}
return output;`),
  http('History page callback'),
  conversationCode('Complete sync request', `
for(const r of $input.all()) if(!r.json.empty && (r.json.error || r.json.statusCode!==200)) throw new Error('SYNC_CALLBACK_FAILED');
const requestId=$('Prepare sync request').first().json.requestId;
return [{json:p.request('/api/internal/conversations/sync',{eventId:'wawp-sync-complete:'+requestId,
 source:'sync',requestId,messages:[],complete:true},$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`),
  http('Sync completion callback'),
],[['Sync request webhook','Prepare sync request'],['Prepare sync request','Read Wawp chat page'],
   ['Read Wawp chat page','Prepare chat jobs'],['Prepare chat jobs','Chat page not empty'],
   ['Chat page not empty','Read Wawp message page',0],['Chat page not empty','Complete sync request',1],
   ['Read Wawp message page','Normalize history page'],['Normalize history page','History page callback'],
   ['History page callback','Complete sync request'],['Complete sync request','Sync completion callback']]);

for (const [filename, w] of [
  ['citas-dispatch.json', dispatch], ['citas-conversations-sync.json',sync], ['citas-inbound.json', inbound],
  ['citas-daily-digest.json', digest], ['citas-alerts.json', alerts],
]) writeFileSync(path.join(dir, filename), JSON.stringify(w, null, 2) + '\n');
