import { EmailProvider, SmsProvider, PushProvider, SendEmailPayload, SendSmsPayload, SendPushPayload } from "./providers.interface";

export class MockEmailProvider implements EmailProvider {
  async send(payload: SendEmailPayload): Promise<{ success: boolean; messageId?: string; error?: string }> {
    console.log(`[MockEmailProvider] Sending Email to ${payload.to}...`);
    console.log(`[MockEmailProvider] Subject: ${payload.subject}`);
    console.log(`[MockEmailProvider] Body: ${payload.body}`);
    // Simulate slight network delay
    await new Promise((resolve) => setTimeout(resolve, 100));
    return {
      success: true,
      messageId: `msg-email-${Math.random().toString(36).substr(2, 9)}`,
    };
  }
}

export class MockSmsProvider implements SmsProvider {
  async send(payload: SendSmsPayload): Promise<{ success: boolean; messageId?: string; error?: string }> {
    console.log(`[MockSmsProvider] Sending SMS to ${payload.to}...`);
    console.log(`[MockSmsProvider] Message: ${payload.message}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return {
      success: true,
      messageId: `msg-sms-${Math.random().toString(36).substr(2, 9)}`,
    };
  }
}

export class MockPushProvider implements PushProvider {
  async send(payload: SendPushPayload): Promise<{ success: boolean; messageId?: string; error?: string }> {
    console.log(`[MockPushProvider] Sending Push Notification to token ${payload.token}...`);
    console.log(`[MockPushProvider] Title: ${payload.title}`);
    console.log(`[MockPushProvider] Body: ${payload.body}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return {
      success: true,
      messageId: `msg-push-${Math.random().toString(36).substr(2, 9)}`,
    };
  }
}

export const mockEmailProvider = new MockEmailProvider();
export const mockSmsProvider = new MockSmsProvider();
export const mockPushProvider = new MockPushProvider();
