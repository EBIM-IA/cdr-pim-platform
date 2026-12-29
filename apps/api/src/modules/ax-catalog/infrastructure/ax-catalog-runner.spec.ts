import { afterEach, it, expect, vi } from 'vitest';
import type { ApiEnv } from '@cdr/config';
import { ProcessAxCatalog } from '../application/process-ax-catalog.use-case';
import { AxCatalogRunner } from './ax-catalog-runner';
const service = (next: () => Promise<boolean>) =>
  new ProcessAxCatalog({ next, run: vi.fn(), configure: vi.fn() });
afterEach(() => {
  vi.useRealTimers();
});
it('drains the backlog, backs off when idle and stops cleanly', async () => {
  vi.useFakeTimers();
  const next = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
  const runner = new AxCatalogRunner(service(next), {
    AX_INTEGRATION_MODE: 'inbound',
    APP_ENV: 'local',
  } as ApiEnv);
  runner.onModuleInit();
  await vi.advanceTimersByTimeAsync(5000);
  expect(next).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(100);
  expect(next).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(next).toHaveBeenCalledTimes(2);
  await runner.onModuleDestroy();
  await vi.advanceTimersByTimeAsync(10000);
  expect(next).toHaveBeenCalledTimes(2);
});
