import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

export interface DomainEventPayload {
  organizationId?: string;
  actorUserId?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Typed domain event emitter following kineticflux's `<feature>.<action>` convention.
 */
@Injectable()
export class DomainEventEmitter {
  constructor(private readonly emitter: EventEmitter2) {}

  emit(eventName: `${string}.${string}`, payload: DomainEventPayload): boolean {
    return this.emitter.emit(eventName, {
      ...payload,
      occurredAt: new Date().toISOString(),
    });
  }
}
