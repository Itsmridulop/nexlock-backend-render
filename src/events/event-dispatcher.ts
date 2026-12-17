import { notificationSubscriber } from "./subscribers/notification.subscriber";
import { auditSubscriber } from "./subscribers/audit.subscriber";
import { timelineSubscriber } from "./subscribers/timeline.subscriber";
import { deviceCommandSubscriber } from "./subscribers/device-command.subscriber";

export interface DomainEvent<T = any> {
  id: string;          // Event UUID
  tenantId: string;
  event: string;       // e.g. "loan.approved"
  module: string;      // e.g. "LOAN"
  category: string;    // SYSTEM, LOAN, EMI, PAYMENT, DEVICE, CUSTOMER, DEALER, SECURITY, ANDROID, MARKETING
  timestamp: Date;
  data: T;             // Event data
  actor: {
    userId?: string;
    staffId?: string;
    email: string;
  };
  requestId?: string;
  correlationId?: string;
}

type EventHandler = (event: DomainEvent) => Promise<void> | void;

export class DomainEventDispatcher {
  private static instance: DomainEventDispatcher;
  private listeners: Map<string, EventHandler[]> = new Map();

  private constructor() {
    // Bootstrap standard domain subscribers
    this.subscribe("*", (event) => notificationSubscriber.handleEvent(event));
    this.subscribe("*", (event) => auditSubscriber.handleEvent(event));
    this.subscribe("*", (event) => timelineSubscriber.handleEvent(event));
    this.subscribe("*", (event) => deviceCommandSubscriber.handleEvent(event));
  }

  public static getInstance(): DomainEventDispatcher {
    if (!DomainEventDispatcher.instance) {
      DomainEventDispatcher.instance = new DomainEventDispatcher();
    }
    return DomainEventDispatcher.instance;
  }

  /**
   * Subscribe to a specific domain event (or wildcard "*").
   */
  public subscribe(eventType: string, handler: EventHandler) {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, []);
    }
    this.listeners.get(eventType)!.push(handler);
  }

  /**
   * Publish a domain event asynchronously to avoid blocking the main thread.
   */
  public async publish(eventType: string, eventData: Omit<DomainEvent, "id" | "timestamp">) {
    const event: DomainEvent = {
      id: Math.random().toString(36).substr(2, 9), // Mock Event UUID
      timestamp: new Date(),
      ...eventData,
    };

    console.log(`[DomainEventDispatcher] Publishing event: ${eventType}`, event);

    // Get handlers for specific event type
    const specificHandlers = this.listeners.get(eventType) || [];
    // Get handlers for wildcard event type
    const wildcardHandlers = this.listeners.get("*") || [];

    const handlers = [...specificHandlers, ...wildcardHandlers];

    // Fire all event handlers asynchronously
    Promise.all(
      handlers.map((handler) => {
        return Promise.resolve(handler(event)).catch((err) => {
          console.error(`Error in event listener handler for ${eventType}:`, err);
        });
      })
    ).catch((err) => {
      console.error(`Unhandled promise rejection in event publishing for ${eventType}:`, err);
    });
  }
}

export const eventDispatcher = DomainEventDispatcher.getInstance();
