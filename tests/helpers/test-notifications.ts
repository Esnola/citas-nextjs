/** Test child processes must never inherit an enabled production transport. */
export function testNotificationEnvironment(): Record<string,string> {
 return {
  NOTIFICATIONS_ENABLED:"false",
  TEST_PHONE_ALLOWLIST:"",
  N8N_DISPATCH_WEBHOOK_URL:"",
  N8N_WEBHOOK_SECRET:"",
  N8N_CALLBACK_SECRET:"",
  N8N_CALLBACK_PREVIOUS_SECRET:"",
  RECIPIENT_HASH_SECRET:"",
  CRON_SECRET:"",
 };
}
