import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Observable, tap } from 'rxjs';

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Requests that change nothing other screens show.
const IGNORED = new Set(['auth', 'inbox', 'changes', 'health']);

/**
 * Change counters per area of the API (first path segment: finances, students, ape…). Screens ask for
 * them every few seconds and reload only when a counter moved, instead of reloading everything.
 */
@Injectable()
export class LiveChanges {
  boot = randomUUID().slice(0, 8);
  private readonly areas = new Map<string, number>();
  private total = 0;

  bump(area: string) {
    if (!area || IGNORED.has(area)) return;
    this.total += 1;
    this.areas.set(area, (this.areas.get(area) || 0) + 1);
  }

  /** Every open screen reloads everything (the whole database changed, e.g. a backup was restored). */
  restart() {
    this.boot = randomUUID().slice(0, 8);
  }

  snapshot() {
    return { version: `${this.boot}.${this.total}`, areas: Object.fromEntries(this.areas) };
  }

  static areaOf(url: string) {
    const path = String(url || '').split('?')[0].replace(/^\/+/, '').split('/');
    return (path[0] === 'api' ? path[1] : path[0]) || '';
  }
}

@Injectable()
export class LiveChangesInterceptor implements NestInterceptor {
  constructor(private readonly changes: LiveChanges) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    if (!request || !WRITES.has(request.method)) return next.handle();
    return next.handle().pipe(tap(() => this.changes.bump(LiveChanges.areaOf(request.originalUrl || request.url))));
  }
}
