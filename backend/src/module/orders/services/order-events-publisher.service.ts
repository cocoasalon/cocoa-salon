import { Injectable, Logger } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { OrderStatusChangedEvent } from '../events/order-status-changed.event';
import {
  ORDER_PAYMENT_APPROVED,
  ORDER_PAYMENT_REJECTED,
  ORDER_RECEIVED_PENDING_PAYMENT,
  ORDER_STATUS_CHANGED,
  sanitizeOrderEventPayload,
} from '../constants/order-events.constants';

export interface CuboOrderDomainEventPayload {
  eventId: string;
  deduplicationKey?: string;
  correlationId?: string | null;
  orderId: string;
  orderNumber: string;
  customerId?: string | null;
  status: string;
  totalAmount?: string;
  currency?: string;
  attemptId?: string;
  reason?: string;
  occurredAt?: Date | string;
}

/**
 * Publisher de eventos de dominio para el módulo de órdenes.
 * BE-ADM-NOT-05: Publicar ORDER_STATUS_CHANGED una sola vez.
 */
@Injectable()
export class OrderEventsPublisherService {
  private readonly logger = new Logger(OrderEventsPublisherService.name);

  // Stream RxJS para transmisión en memoria desacoplada del evento
  private readonly statusChangedSubject =
    new Subject<OrderStatusChangedEvent>();
  private readonly receivedPendingPaymentSubject =
    new Subject<CuboOrderDomainEventPayload>();
  private readonly paymentApprovedSubject =
    new Subject<CuboOrderDomainEventPayload>();
  private readonly paymentRejectedSubject =
    new Subject<CuboOrderDomainEventPayload>();

  // Caché de eventId / deduplicationKey para evitar doble emisión en reintentos internos
  private readonly processedEventIds = new Set<string>();

  /**
   * Observable público para suscriptores del evento ORDER_STATUS_CHANGED.
   */
  get onOrderStatusChanged$(): Observable<OrderStatusChangedEvent> {
    return this.statusChangedSubject.asObservable();
  }

  get onOrderReceivedPendingPayment$(): Observable<CuboOrderDomainEventPayload> {
    return this.receivedPendingPaymentSubject.asObservable();
  }

  get onOrderPaymentApproved$(): Observable<CuboOrderDomainEventPayload> {
    return this.paymentApprovedSubject.asObservable();
  }

  get onOrderPaymentRejected$(): Observable<CuboOrderDomainEventPayload> {
    return this.paymentRejectedSubject.asObservable();
  }

  /**
   * Publica el evento ORDER_STATUS_CHANGED una sola vez por transición efectiva.
   *
   * @param event Instancia del evento tipado OrderStatusChangedEvent
   * @returns boolean Indica si el evento fue emitido (true) o si fue ignorado por duplicidad (false)
   */
  publishOrderStatusChanged(event: OrderStatusChangedEvent): boolean {
    if (!event || !event.eventId) {
      this.logger.warn('Intento de publicar evento inválido o sin eventId');
      return false;
    }

    // Evitar doble emisión por reintento interno
    if (this.processedEventIds.has(event.eventId)) {
      this.logger.debug(
        `[${ORDER_STATUS_CHANGED}] Evento omitido por duplicidad en publisher. eventId=${event.eventId}`,
      );
      return false;
    }

    this.processedEventIds.add(event.eventId);

    // Mantenimiento preventivo del Set para controlar memoria
    if (this.processedEventIds.size > 5000) {
      const firstItem = this.processedEventIds.values().next().value;
      if (firstItem) {
        this.processedEventIds.delete(firstItem);
      }
    }

    // Logging estructurado y seguro (sin PII ni tokens sensibles)
    this.logger.log(
      `[${ORDER_STATUS_CHANGED}] Evento publicado. eventId=${event.eventId} orderNumber=${event.orderNumber} transition=${event.previousStatus}->${event.newStatus} customerId=${event.customerId ?? 'GUEST'}`,
    );

    // Emitir el evento a los observadores
    this.statusChangedSubject.next(event);
    return true;
  }

  publishOrderReceivedPendingPayment(
    payload: CuboOrderDomainEventPayload,
  ): boolean {
    return this.publishSanitizedDomainEvent(
      ORDER_RECEIVED_PENDING_PAYMENT,
      payload,
      this.receivedPendingPaymentSubject,
    );
  }

  publishOrderPaymentApproved(payload: CuboOrderDomainEventPayload): boolean {
    return this.publishSanitizedDomainEvent(
      ORDER_PAYMENT_APPROVED,
      payload,
      this.paymentApprovedSubject,
    );
  }

  publishOrderPaymentRejected(payload: CuboOrderDomainEventPayload): boolean {
    return this.publishSanitizedDomainEvent(
      ORDER_PAYMENT_REJECTED,
      payload,
      this.paymentRejectedSubject,
    );
  }

  private publishSanitizedDomainEvent(
    eventType: string,
    payload: CuboOrderDomainEventPayload,
    subject: Subject<CuboOrderDomainEventPayload>,
  ): boolean {
    if (!payload || !payload.orderId) {
      this.logger.warn(`Intento de publicar ${eventType} inválido o sin orderId`);
      return false;
    }

    const dedupKey =
      payload.deduplicationKey || `${eventType}:${payload.eventId || payload.orderId}`;

    if (this.processedEventIds.has(dedupKey)) {
      this.logger.debug(
        `[${eventType}] Evento omitido por duplicidad en publisher. key=${dedupKey}`,
      );
      return false;
    }

    this.processedEventIds.add(dedupKey);
    if (this.processedEventIds.size > 5000) {
      const firstItem = this.processedEventIds.values().next().value;
      if (firstItem) {
        this.processedEventIds.delete(firstItem);
      }
    }

    const sanitized = sanitizeOrderEventPayload(payload) as CuboOrderDomainEventPayload;
    this.logger.log(
      `[${eventType}] Evento publicado. key=${dedupKey} orderNumber=${sanitized.orderNumber} status=${sanitized.status} customerId=${sanitized.customerId ?? 'GUEST'}`,
    );

    subject.next(sanitized);
    return true;
  }
}
