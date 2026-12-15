import {
  BadRequestException,
  Logger,
  PayloadTooLargeException,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { PaymentAttempt } from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import {
  CUBO_WEBHOOK_MAX_BYTES,
  CuboWebhookController,
} from './cubo-webhook.controller';
import { CuboWebhookService } from './cubo-webhook.service';
import { CuboWebhookDto } from './dto/cubo-webhook.dto';

describe('BE-CUBO-16: Recepción, validación y registro del webhook Cubo', () => {
  let controller: CuboWebhookController;
  let service: CuboWebhookService;
  let mockAttemptRepo: { findOne: jest.Mock };
  let mockEventRepo: { create: jest.Mock; save: jest.Mock };
  let savedEvents: any[];
  let seenEventKeys: Set<string>;

  const webhookValidationPipe = new ValidationPipe({
    whitelist: false,
    forbidNonWhitelisted: false,
    transform: true,
  });

  const validSucceededPayload = {
    identifier: 'pi_cubo_valid_001',
    status: 'SUCCEEDED',
    referenceId: 'cubo_ref_001',
    authorizationCode: 'AUTH123',
    processedAt: '2026-12-15T16:00:00.000Z',
    paymentType: 'ONE_USE_LINK',
    amount: 5000,
    metadata: {
      orderId: '11111111-1111-4111-8111-111111111111',
      attemptId: '22222222-2222-4222-8222-222222222222',
    },
  };

  beforeEach(async () => {
    savedEvents = [];
    seenEventKeys = new Set();

    mockAttemptRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        if (where?.paymentIntentToken === 'pi_cubo_valid_001') {
          return {
            id: 'attempt-uuid-1',
            paymentId: 'payment-uuid-1',
            paymentIntentToken: 'pi_cubo_valid_001',
          };
        }
        return null;
      }),
    };

    mockEventRepo = {
      create: jest.fn((dto: any) => ({ ...dto })),
      save: jest.fn().mockImplementation(async (ev: any) => {
        if (seenEventKeys.has(ev.eventKey)) {
          const dupErr: any = new Error('duplicate key value');
          dupErr.code = '23505';
          throw dupErr;
        }
        seenEventKeys.add(ev.eventKey);
        savedEvents.push(ev);
        return { id: `evt-${savedEvents.length}`, ...ev };
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CuboWebhookController],
      providers: [
        CuboWebhookService,
        {
          provide: getRepositoryToken(PaymentAttempt),
          useValue: mockAttemptRepo,
        },
        {
          provide: getRepositoryToken(PaymentEvent),
          useValue: mockEventRepo,
        },
      ],
    }).compile();

    controller = module.get(CuboWebhookController);
    service = module.get(CuboWebhookService);
  });

  it('persiste duraderamente eventos SUCCEEDED y REJECTED asociados antes de responder 200 OK', async () => {
    const dto1 = await webhookValidationPipe.transform(validSucceededPayload, {
      type: 'body',
      metatype: CuboWebhookDto,
    });
    const res1 = await controller.receiveWebhook(dto1, { headers: {} });

    expect(res1.received).toBe(true);
    expect(res1.duplicate).toBe(false);
    expect(res1.associated).toBe(true);
    expect(savedEvents).toHaveLength(1);
    expect(savedEvents[0]).toMatchObject({
      attemptId: 'attempt-uuid-1',
      paymentId: 'payment-uuid-1',
      eventType: 'CUBO_WEBHOOK_SUCCEEDED',
      status: 'SUCCEEDED',
    });

    const dto2 = await webhookValidationPipe.transform(
      {
        identifier: 'pi_cubo_valid_001',
        status: 'REJECTED',
        processedAt: '2026-12-15T16:05:00.000Z',
        amount: 5000,
      },
      { type: 'body', metatype: CuboWebhookDto },
    );
    const res2 = await controller.receiveWebhook(dto2, { headers: {} });
    expect(res2.received).toBe(true);
    expect(savedEvents).toHaveLength(2);
    expect(savedEvents[1].eventType).toBe('CUBO_WEBHOOK_REJECTED');
  });

  it.each([
    { ...validSucceededPayload, identifier: '' },
    { ...validSucceededPayload, status: 'PENDING' },
    { ...validSucceededPayload, status: 'HACKED' },
    { ...validSucceededPayload, amount: 0 },
    { ...validSucceededPayload, amount: -100 },
    { ...validSucceededPayload, amount: 12.5 },
    { ...validSucceededPayload, processedAt: 'no-es-fecha-iso' },
    { ...validSucceededPayload, identifier: 'x'.repeat(129) },
  ])(
    'rechaza payload inválido (%o) con 400 BadRequestException sin persistir evento',
    async (badPayload) => {
      await expect(
        webhookValidationPipe.transform(badPayload, {
          type: 'body',
          metatype: CuboWebhookDto,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(savedEvents).toHaveLength(0);
    },
  );

  it('rechaza payloads sobredimensionados (> 32 KB) con 413 PayloadTooLargeException sin persistir', async () => {
    const oversizedPayload: any = {
      ...validSucceededPayload,
      extraBlob: 'a'.repeat(CUBO_WEBHOOK_MAX_BYTES + 100),
    };

    await expect(
      controller.receiveWebhook(oversizedPayload, {
        headers: { 'content-length': String(CUBO_WEBHOOK_MAX_BYTES + 500) },
      }),
    ).rejects.toThrow(PayloadTooLargeException);

    expect(savedEvents).toHaveLength(0);
  });

  it('acepta campos extra desconocidos (evolución de contrato) y descarta campos sensibles antes de persistir', async () => {
    const evolvedPayload = {
      ...validSucceededPayload,
      newProviderField: 'v2_feature',
      pan: '4111111111111111',
      cvv: '999',
      apiKey: 'secret_should_not_persist',
    };

    const dto = await webhookValidationPipe.transform(evolvedPayload, {
      type: 'body',
      metatype: CuboWebhookDto,
    });
    const res = await controller.receiveWebhook(dto, { headers: {} });

    expect(res.received).toBe(true);
    expect(savedEvents).toHaveLength(1);
    expect(savedEvents[0].rawPayload.newProviderField).toBe('v2_feature');
    expect(savedEvents[0].rawPayload.pan).toBeUndefined();
    expect(savedEvents[0].rawPayload.cvv).toBeUndefined();
    expect(savedEvents[0].rawPayload.apiKey).toBeUndefined();
  });

  it('deduplica eventos repetidos con la misma eventKey respondiendo 200 OK sin duplicar registro', async () => {
    const dto = await webhookValidationPipe.transform(validSucceededPayload, {
      type: 'body',
      metatype: CuboWebhookDto,
    });

    const first = await controller.receiveWebhook(dto, { headers: {} });
    const second = await controller.receiveWebhook(dto, { headers: {} });

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.eventKey).toBe(first.eventKey);
    expect(savedEvents).toHaveLength(1);
  });

  it('registra evento UNASSOCIATED sin asociar órdenes cuando identifier no existe aunque traiga metadata.orderId falsificado', async () => {
    const forgedPayload = {
      ...validSucceededPayload,
      identifier: 'pi_unknown_forged_999',
      metadata: {
        orderId: '99999999-9999-4999-8999-999999999999',
      },
    };

    const dto = await webhookValidationPipe.transform(forgedPayload, {
      type: 'body',
      metatype: CuboWebhookDto,
    });
    const res = await controller.receiveWebhook(dto, { headers: {} });

    expect(res.received).toBe(true);
    expect(res.associated).toBe(false);
    expect(savedEvents).toHaveLength(1);
    expect(savedEvents[0].attemptId).toBeNull();
    expect(savedEvents[0].paymentId).toBeNull();
    expect(savedEvents[0].eventType).toBe('CUBO_WEBHOOK_UNASSOCIATED');
  });

  it('responde 503 ServiceUnavailableException ante fallo temporal de BD y no loguea el payload completo', async () => {
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    mockEventRepo.save.mockRejectedValueOnce(new Error('ECONNRESET'));

    const dto = await webhookValidationPipe.transform(validSucceededPayload, {
      type: 'body',
      metatype: CuboWebhookDto,
    });

    await expect(
      service.handleWebhook(dto, {}),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const loggedMsg = String(errorSpy.mock.calls[0][0]);
    expect(loggedMsg).toContain('cubo_webhook_persistence_failed');
    expect(loggedMsg).not.toContain('pi_cubo_valid_001');
    expect(loggedMsg).not.toContain('AUTH123');
    errorSpy.mockRestore();
  });
});
