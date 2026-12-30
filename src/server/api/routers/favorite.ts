import { requiredRow, rethrowMutationError } from "~/server/mutationErrors";
import type { PartialKey } from "@/types";
import { TRPCError } from "@trpc/server";
import _ from "lodash";
import { z } from "zod";
import type { FavoriteBus, FavoriteStop } from "~/server/models";
import {
  createTRPCRouter,
  privateProcedure,
  userProcedure,
} from "~/server/api/trpc";

function isValidPriority<T extends { priority: number }>(
  list: PartialKey<T, "priority">[],
): list is T[] {
  return (
    _.find(list, (bus) => bus.priority === undefined) === undefined &&
    new Set(list.map((b) => b.priority)).size === list.length
  );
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
      const buses = await ctx.db.orm.public.FavoriteBus.where({
        userId: ctx.session.userId,
      }).all();
      const newBusesList = buses.map((bus) => ({
        ...bus,
        priority: input.priority[bus.id.toString()],
      }));
      if (!isValidPriority<FavoriteBus>(newBusesList)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid priority",
        });
      }
      return ctx.db.transaction(async (tx) => {
        for (const { id, priority } of newBusesList)
          await tx.orm.public.FavoriteBus.where({
            id,
            userId: ctx.session.userId,
          }).updateFirst({ priority });
        return { count: newBusesList.length };
      });
    }),
  delBus: privateProcedure
    .input(z.object({ busId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const favorites = ctx.db.orm.public.FavoriteBus.where({
        userId: ctx.session.userId,
      });
      const buses = await favorites.orderBy((b) => b.priority.asc()).all();
      const count = await favorites.where(input).deleteAndCount();
      await Promise.all(
        buses
          .filter((bus) => bus.busId !== input.busId)
          .map(async ({ id }, priority) => {
            requiredRow(
              await ctx.db.orm.public.FavoriteBus.where({ id }).updateFirst({
                priority,
              }),
              "update",
            );
          }),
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
      const stops = await ctx.db.orm.public.FavoriteStop.where({
        userId: ctx.session.userId,
      }).all();
      const newStopList = stops.map((stop) => ({
        ...stop,
        priority: input.priority[stop.id.toString()],
      }));
      if (!isValidPriority<FavoriteStop>(newStopList)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid priority",
        });
      }
      return ctx.db.transaction(async (tx) => {
        for (const { id, priority } of newStopList)
          await tx.orm.public.FavoriteStop.where({
            id,
            userId: ctx.session.userId,
          }).updateFirst({ priority });
        return { count: newStopList.length };
      });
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
        for (const [priority, row] of remaining.entries()) {
          if (row.priority !== priority)
            await favorites.where({ id: row.id }).updateFirst({ priority });
        }
        return count;
      });
    }),
});
