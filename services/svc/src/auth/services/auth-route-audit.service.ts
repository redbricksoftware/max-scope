import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, REQUIRED_PERMISSIONS_KEY } from '../decorators/auth.decorators.js';

/**
 * Audits every registered controller route at startup to guarantee every route
 * is explicitly marked either `@Public()` or `@RequirePermissions(...)`.
 */
@Injectable()
export class AuthRouteAuditService implements OnModuleInit {
  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly metadataScanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onModuleInit(): void {
    const violations = this.findUnannotatedRoutes();
    if (violations.length > 0 && process.env.NODE_ENV !== 'test') {
      throw new Error(
        `AuthRouteAudit failed — unannotated controller route(s):\n${violations.join('\n')}`,
      );
    }
  }

  findUnannotatedRoutes(): string[] {
    const violations: string[] = [];
    for (const wrapper of this.discoveryService.getControllers()) {
      const instance = wrapper.instance as Record<string, unknown> | undefined;
      if (!instance) continue;
      const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
      const classPublic = this.reflector.get<boolean>(IS_PUBLIC_KEY, instance.constructor);
      const classPerms = this.reflector.get<string[]>(
        REQUIRED_PERMISSIONS_KEY,
        instance.constructor,
      );

      for (const methodName of this.metadataScanner.getAllMethodNames(proto)) {
        const handler = proto[methodName];
        if (typeof handler !== 'function') continue;
        const routePath = Reflect.getMetadata('path', handler) as string | undefined;
        if (routePath === undefined) continue;
        const methodPublic = this.reflector.get<boolean>(IS_PUBLIC_KEY, handler);
        const methodPerms = this.reflector.get<string[]>(REQUIRED_PERMISSIONS_KEY, handler);
        const hasMeta =
          Boolean(classPublic) ||
          Boolean(methodPublic) ||
          (classPerms?.length ?? 0) > 0 ||
          (methodPerms?.length ?? 0) > 0;
        if (!hasMeta) {
          violations.push(`${instance.constructor.name}.${methodName}`);
        }
      }
    }
    return violations;
  }
}
