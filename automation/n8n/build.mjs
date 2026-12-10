import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const shared = readFileSync(path.join(dir, 'protocol.js.txt'), 'utf8');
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
// SMTP evidence is channel-specific: it must not block an approved WhatsApp dispatch.
if (d.channel === 'email') {
  if ($env.CITAS_SMTP_15S_VERIFIED !== 'true') throw new Error('SMTP_15S_GATE_CLOSED');
  if (!p.validEmail($env.CITAS_SMTP_FROM)) throw new Error('SMTP_FROM_REQUIRED');
}
return [{json:{d,...p.authorize(d,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}}];`);
const auth = http('Authorize');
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
  ...wawp.parameters, url: 'https://api.wawp.net/v2/send/text',
  authentication: 'genericCredentialType', genericAuthType: 'httpCustomAuth',
  sendHeaders: false, sendBody: true, contentType: 'json', specifyBody: 'json',
  jsonBody: "={{ ({chatId:$('Prepare dispatch').first().json.d.recipient.slice(1)+'@c.us',message:$('Prepare dispatch').first().json.d.message,message_type:['confirmation','cancellation','reschedule'].includes($('Prepare dispatch').first().json.d.kind)?'transactional':'notification',respect_opt_out:true}) }}",
};
// Raw body is a string: n8n 2.49.5 spreads it into character keys when merging Custom Auth.
// JSON body is parsed into an object before credential.body is merged (no secret in Code nodes).
delete wawp.parameters.body;
delete wawp.parameters.rawContentType;
wawp.credentials = { httpCustomAuth: { id: 'CONFIGURE_WAWP_CREDENTIAL', name: 'Wawp body auth (configure)' } };
const emailResult = code('Email result', `return [{json:p.result($('Prepare dispatch').first().json.d,'smtp',$input.first().json,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`);
const wawpResult = code('Wawp result', `return [{json:p.result($('Prepare dispatch').first().json.d,'wawp',$input.first().json,$env.CITAS_N8N_TO_NEXT_HMAC_SECRET)}];`);
const dispatch = workflow('citas-phase3-dispatch', 'Citas | Dispatch (Fase3)', [
  webhook('Dispatch webhook', 'citas-dispatch'), prepare, auth,
  iff('Send permitted', "={{ !$json.error && $json.statusCode === 200 && $json.body?.decision === 'send' }}"),
  iff('Email channel', "={{ $('Prepare dispatch').first().json.d.channel === 'email' }}"),
  email, wawp, emailResult, wawpResult, http('Result callback'), respond,
], [
  ['Dispatch webhook','Prepare dispatch'], ['Prepare dispatch','Authorize'], ['Authorize','Send permitted'],
  ['Send permitted','Email channel',0], ['Send permitted','Respond',1],
  ['Email channel','Email native',0], ['Email channel','Wawp one call',1],
  ['Email native','Email result'], ['Wawp one call','Wawp result'],
  ['Email result','Result callback'], ['Wawp result','Result callback'], ['Result callback','Respond'],
]);
const inbound = workflow('citas-phase3-inbound', 'Citas | Inbound + ACK (CLOSED)', [
  webhook('Wawp origin webhook', 'citas-wawp-closed'),
  code('Origin guard CLOSED', `// n8n-to-Next HMAC does not authenticate Wawp. No env bypass.
throw new Error('WAWP_ORIGIN_GUARD_NOT_CONFIGURED');`),
], [['Wawp origin webhook','Origin guard CLOSED']]);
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
for (const [filename, w] of [
  ['citas-dispatch.json', dispatch], ['citas-inbound.json', inbound],
  ['citas-daily-digest.json', digest], ['citas-alerts.json', alerts],
]) writeFileSync(path.join(dir, filename), JSON.stringify(w, null, 2) + '\n');
