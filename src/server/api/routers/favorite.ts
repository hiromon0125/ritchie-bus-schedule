import { rethrowMutationError } from "~/server/mutationErrors";
import type { Database } from "~/server/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  createTRPCRouter,
  privateProcedure,
  userProcedure,
} from "~/server/api/trpc";

type FavoriteModels = Pick<
  Database["orm"]["public"],
  "FavoriteBus" | "FavoriteStop"
>;
type Priority = { id: number; priority: number };

function validatePriorities(
  rows: { id: number }[],
  requested: Record<string, number>,
): Priority[] {
  const priorities = rows.map(({ id }) => {
    const priority = requested[id];
    if (priority === undefined)
      throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid priority" });
    return { id, priority };
  });
  if (new Set(priorities.map((row) => row.priority)).size !== rows.length)
    throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid priority" });
  return priorities;
}

async function updatePriorities(
  models: FavoriteModels,
  model: keyof FavoriteModels,
  userId: string,
  rows: Priority[],
) {
  if (!rows.length) return { count: 0 };
  const ids = rows.map((row) => row.id);
  const priorities = JSON.stringify(
    Object.fromEntries(rows.map(({ id, priority }) => [id, priority])),
  );
  const count =
    model === "FavoriteBus"
      ? await models.FavoriteBus.where({ userId })
          .where((row) => row.id.in(ids))
          .updateAndCount((row, { fns }) => ({
            priority:
              fns.raw`(${priorities}::jsonb ->> ${row.id}::text)::int`.returns(
                "pg/int4@1",
              ),
          }))
      : await models.FavoriteStop.where({ userId })
          .where((row) => row.id.in(ids))
          .updateAndCount((row, { fns }) => ({
            priority:
              fns.raw`(${priorities}::jsonb ->> ${row.id}::text)::int`.returns(
                "pg/int4@1",
              ),
          }));
  return { count };
}

export const favoriteRouter = createTRPCRouter({
  getAllBus: privateProcedure.query(async ({ ctx }) => {
    return ctx.db.orm.public.FavoriteBus.where({
      userId: ctx.session.userId,
    }).all();
  }),
  addBus: privateProcedure
    .input(
      z.object({
        busId: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const lastBus = await ctx.db.orm.public.FavoriteBus.where({
        userId: ctx.session.userId,
      })
        .orderBy((f) => f.priority.desc())
        .first();
      const newPriority = lastBus != null ? lastBus.priority + 1 : 0;
      return ctx.db.orm.public.FavoriteBus.create({
        userId: ctx.session.userId,
        busId: input.busId,
        priority: newPriority,
      }).catch(rethrowMutationError);
    }),
  toggleBus: userProcedure
    .input(
      z.object({
        busId: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.session.userId == null) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "User not logged in",
        });
      }
      const userId = ctx.session.userId;
      const { busId } = input;
      if (
        (await ctx.db.orm.public.FavoriteBus.where({
          userId,
          busId,
        }).first()) != null
      ) {
        return {
          count: await ctx.db.orm.public.FavoriteBus.where({
            userId,
            busId,
          }).deleteAndCount(),
        };
      }
      return ctx.db.orm.public.FavoriteBus.create({
        userId,
        busId,
        priority: (
          await ctx.db.orm.public.FavoriteBus.where({ userId }).aggregate(
            (a) => ({ total: a.count() }),
          )
        ).total,
      }).catch(rethrowMutationError);
    }),
  toggleStop: userProcedure
    .input(
      z.object({
        stopId: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.session.userId == null) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "User not logged in",
        });
      }
      const userId = ctx.session.userId;
      const { stopId } = input;
      if (
        (await ctx.db.orm.public.FavoriteStop.where({
          userId,
          stopId,
        }).first()) != null
      ) {
        return {
          count: await ctx.db.orm.public.FavoriteStop.where({
            userId,
            stopId,
          }).deleteAndCount(),
        };
      }
      return ctx.db.orm.public.FavoriteStop.create({
        userId,
        stopId,
        priority: (
          await ctx.db.orm.public.FavoriteStop.where({ userId }).aggregate(
            (a) => ({ total: a.count() }),
          )
        ).total,
      }).catch(rethrowMutationError);
    }),
  isBusFavorited: userProcedure
    .input(z.number().nullable())
    .query(async ({ ctx, input }) => {
      if (ctx.session.userId == null || input == null) {
        return false;
      }
      const bus = await ctx.db.orm.public.FavoriteBus.where({
        userId: ctx.session.userId,
        busId: input,
      }).first();
      return bus != null;
    }),
  isStopFavorited: userProcedure
    .input(z.number().nullable())
    .query(async ({ ctx, input }) => {
      if (ctx.session.userId == null || input == null) {
        return false;
      }
      const stop = await ctx.db.orm.public.FavoriteStop.where({
        userId: ctx.session.userId,
        stopId: input,
      }).first();
      return stop != null;
    }),
  reorderBus: privateProcedure
    .input(z.object({ priority: z.record(z.string(), z.number()) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.userId;
      const models = ctx.db.orm.public;
      const rows = await models.FavoriteBus.where({ userId })
        .select("id")
        .all();
      return updatePriorities(
        models,
        "FavoriteBus",
        userId,
        validatePriorities(rows, input.priority),
      );
    }),
  delBus: privateProcedure
    .input(z.object({ busId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const favorites = ctx.db.orm.public.FavoriteBus.where({
        userId: ctx.session.userId,
      });
      const buses = await favorites.orderBy((b) => b.priority.asc()).all();
      const count = await favorites.where(input).deleteAndCount();
      const remaining = buses
        .filter((bus) => bus.busId !== input.busId)
        .map(({ id }, priority) => ({ id, priority }));
      await updatePriorities(
        ctx.db.orm.public,
        "FavoriteBus",
        ctx.session.userId,
        remaining,
      );
      return count;
    }),
  getAllStop: privateProcedure.query(async ({ ctx }) => {
    return ctx.db.orm.public.FavoriteStop.where({
      userId: ctx.session.userId,
    }).all();
  }),
  addStop: privateProcedure
    .input(
      z.object({
        stopId: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.orm.public.FavoriteStop.create({
        userId: ctx.session.userId,
        stopId: input.stopId,
        priority: (
          await ctx.db.orm.public.FavoriteStop.where({
            userId: ctx.session.userId,
          }).aggregate((a) => ({ total: a.count() }))
        ).total,
      }).catch(rethrowMutationError);
    }),
  reorderStop: privateProcedure
    .input(z.object({ priority: z.record(z.string(), z.number()) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.userId;
      const models = ctx.db.orm.public;
      const rows = await models.FavoriteStop.where({ userId })
        .select("id")
        .all();
      return updatePriorities(
        models,
        "FavoriteStop",
        userId,
        validatePriorities(rows, input.priority),
      );
    }),
  delStop: privateProcedure
    .input(z.object({ stopId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        const favorites = tx.orm.public.FavoriteStop.where({
          userId: ctx.session.userId,
        });
        const count = await favorites.where(input).deleteAndCount();
        const remaining = await favorites
          .orderBy((f) => f.priority.asc())
          .all();
        const changed = remaining.flatMap((row, priority) =>
          row.priority === priority ? [] : [{ id: row.id, priority }],
        );
        await updatePriorities(
          tx.orm.public,
          "FavoriteStop",
          ctx.session.userId,
          changed,
        );
        return count;
      });
    }),
});
