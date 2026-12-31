import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { Role } from '@mmrc/shared';
import type { Deps } from './deps.ts';
import { AppError } from './errors.ts';

export interface AuthUser {
  id: number;
  role: Role;
  username: string;
  mustChangePassword: boolean;
}

export interface Ctx {
  deps: Deps;
  req: Request;
  res: Response;
  user: AuthUser;
  now: Date;
}

/**
 * Every address the API answers. `access` is compulsory, so a route can't be added
 * without deciding who may use it. The value returned by `run` is sent as JSON.
 */
export interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  access: Role | readonly Role[] | 'signed_in' | 'public';
  run(ctx: Ctx): unknown;
}

const invalid = (issues: z.core.$ZodIssue[]) => {
  const fields: Record<string, string> = {};
  for (const issue of issues) fields[issue.path.join('.')] ??= issue.message;
  return new AppError(400, 'INVALID', issues[0]?.message ?? 'Some details are not right', { fields });
};

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw invalid(result.error.issues);
  return result.data;
}

export const readBody = <S extends z.ZodType>(ctx: Ctx, schema: S) => parse(schema, ctx.req.body ?? {});
export const readQuery = <S extends z.ZodType>(ctx: Ctx, schema: S) => parse(schema, ctx.req.query);

export function readId(ctx: Ctx, name = 'id'): number {
  const value = String(ctx.req.params[name]);
  if (!/^[1-9]\d{0,15}$/.test(value)) throw new AppError(404, 'NOT_FOUND', 'Not found');
  return Number(value);
}
