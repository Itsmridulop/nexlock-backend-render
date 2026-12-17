export interface SendEmailPayload {
  to: string;
  subject: string;
  body: string;
  metadata?: Record<string, any>;
}

export interface SendSmsPayload {
  to: string;
  message: string;
  metadata?: Record<string, any>;
}

export interface SendPushPayload {
  token: string;
  title: string;
  body: string;
  metadata?: Record<string, any>;
}

export interface EmailProvider {
  send(payload: SendEmailPayload): Promise<{ success: boolean; messageId?: string; error?: string }>;
}

export interface SmsProvider {
  send(payload: SendSmsPayload): Promise<{ success: boolean; messageId?: string; error?: string }>;
}

export interface PushProvider {
  send(payload: SendPushPayload): Promise<{ success: boolean; messageId?: string; error?: string }>;
}
