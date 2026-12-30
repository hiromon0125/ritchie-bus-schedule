import { requiredRow, rethrowMutationError } from "~/server/mutationErrors";
import type { Database } from "~/server/db";

import { getCurrentTimeServer, NEWYORK_TIMEZONE } from "@/util";
import _ from "lodash";
import { DateTime } from "luxon";
import { z } from "zod";
import { type Routes } from "~/server/models";
import {
  adminProcedure,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import { LONG_CACHE_TIME_OPTION, type ThenArg } from "../cacheUtil";
function resetDate(date: Date) {
  date.setUTCFullYear(1970, 0, 1);
  date.setUTCSeconds(0);
  date.setUTCMilliseconds(0);
  return date;
}

function routes(
  db: Database,
  { busId, stopId }: { busId: number; stopId?: number },
) {
  return db.orm.public.Routes.where({ busId }).with(
    (q) => !!stopId && q.where({ stopId }),
  );
}

async function getRoutePaginated(
  db: Database,
  input: {
    busId: number;
    stopId?: number;
    limit: number;
    cursor?: { id: number; index: number } | null;
  },
) {
  const { cursor, limit } = input;
  const query = routes(db, input).orderBy((r) => r.index.asc());
  // nextCursor points to the first row of the next page.
  let res: Routes[];
  if (cursor) {
    const anchor = await routes(db, input)
      .where({ id: cursor.id })
      .select("index")
      .first();
    if (!anchor) return { data: [], nextCursor: undefined };
    const tied = await query.where({ index: anchor.index }).all();
    const start = tied.findIndex((row) => row.id === cursor.id);
    if (start < 0) return { data: [], nextCursor: undefined };
    res = tied.slice(start, start + limit + 1);
    if (res.length <= limit) {
      const following = await query
        .where((row) => row.index.gt(anchor.index))
        .limit(limit + 1 - res.length)
        .all();
      res.push(...following);
    }
  } else {
    res = await query.limit(limit + 1).all();
  }
  let nextCursor: typeof input.cursor;
  if (res.length > input.limit) {
    const curs = res.pop()!;
    nextCursor = {
      id: curs.id,
      index: curs.index,
    };
  }
  return {
    data: res,
    nextCursor,
  };
}
type ReturnGetRoutePaginated = ThenArg<ReturnType<typeof getRoutePaginated>>;

export const routesRouter = createTRPCRouter({
  getAllByBusId: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `routes:${input.busId}:${input.stopId ?? "undStopId"}`;
      const cached = await ctx.cacheGet<Routes[]>(cacheKey);
      if (cached) return cached;
      const res = await routes(ctx.db, input)
        .orderBy((r) => r.index.asc())
        .all();
      return await ctx.cacheSetReturn(cacheKey, res, LONG_CACHE_TIME_OPTION);
    }),
  getAllByBusIdPaginated: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
        limit: z.number().min(1).max(100).default(10),
        cursor: z
          .object({
            id: z.number(),
            index: z.number(),
          })
          .nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const cacheKey = `routes:${input.busId}:${input.stopId ?? "undStopId"}:${input.cursor?.id ?? "undCursor"}:${input.limit}`;
      const cached = await ctx.cacheGet<ReturnGetRoutePaginated>(cacheKey);
      if (cached) return cached;
      const result = await getRoutePaginated(ctx.db, input);
      return await ctx.cacheSetReturn<ReturnGetRoutePaginated>(
        cacheKey,
        result,
        LONG_CACHE_TIME_OPTION,
      );
    }),
  updateRoutes: adminProcedure
    .input(
      z.object({
        busId: z.number(),
        stopIds: z.array(z.number()),
        routes: z.array(
          z.object({
            id: z.number().optional(),
            busId: z.number(),
            stopId: z.number(),
            index: z.number(),
            deptTime: z.date(),
            arriTime: z.date().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { busId, stopIds } = input;
      const { Bus, Stops, Routes } = ctx.db.orm.public;
      const [, stops] = await Promise.all([
        Routes.where({ busId }).deleteAndCount(),
        Stops.where((s) => s.buses.some({ id: busId }))
          .where((s) => s.id.notIn(stopIds))
          .select("id")
          .all(),
      ]);
      return Promise.all([
        ...stops.map(async (stop) => {
          requiredRow(
            await Stops.where({ id: stop.id }).updateFirst({
              buses: (b) => b.disconnect([{ id: busId }]),
            }),
            "update",
          );
        }),
        input.routes.length
          ? Routes.createAndCount(
              input.routes.map((route) => ({
                ...route,
                deptTime: resetDate(route.deptTime),
                arriTime: route.arriTime ? resetDate(route.arriTime) : null,
              })),
            ).then((count) => ({ count }))
          : { count: 0 },
        Bus.where({ id: busId })
          .updateFirst({
            stops: (s) => s.connect(stopIds.map((id) => ({ id }))),
          })
          .then((bus) => requiredRow(bus, "update")),
        ctx.cacheDel([
          `routes:${busId}:*`,
          `stops:bus:${busId}`,
          `stops:all:rel:*`,
        ]),
      ]).catch(rethrowMutationError);
    }),
  getCurrentRouteOfBus: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const now = getCurrentTimeServer().dt.toJSDate();
      const res = await routes(ctx.db, input)
        .where((r) => r.deptTime.gt(now))
        .orderBy((r) => r.deptTime.asc())
        .first();
      return res;
    }),
  isBusOperating: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        isVisible: z.boolean().default(true),
      }),
    )
    .query(async ({ ctx, input }) => {
      const res = await ctx.db.orm.public.Bus.where({
        id: input.busId,
        isVisible: input.isVisible,
      })
        .include("operatingDays")
        .first();
      if (!res) return false;
      const opDay = _.find(res.operatingDays, (opDay) => {
        const { day: dayUTC, isWeekly } = opDay;
        const nowDate = getCurrentTimeServer().nowWeekday;
        const day = DateTime.fromJSDate(dayUTC, {
          zone: NEWYORK_TIMEZONE,
        });
        return (
          (isWeekly && day.weekday === nowDate) ||
          day.diff(DateTime.utc(), "days").days === 0
        );
      });
      return !!opDay;
    }),
  isLastBusFinished: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      /**
       * This is used so that the client does not have to go up the pagination of the routes to check if the last bus has finished.
       * This is useful for when the bus is done for the day and the server guesses that the current route is undefined which the client
       * instead interprets that as the server is unable to fetch the current route thus manually checking on the client side by
       * going from the first route of the day to the very last. This creates a flickering effect and uses unnecessary resources.
       */
      const lastRoute = await ctx.db.orm.public.Routes.where({
        busId: input.busId,
      })
        .with(
          (q) =>
            input.stopId !== undefined && q.where({ stopId: input.stopId }),
        )
        .orderBy((r) => r.deptTime.desc())
        .first();
      if (!lastRoute) return false;
      const lastRouteDate = lastRoute.deptTime;
      const nowDateTime = getCurrentTimeServer().dt;
      const lastRouteUTCDateTime = DateTime.fromJSDate(lastRouteDate, {
        zone: "utc",
      });

      return nowDateTime > lastRouteUTCDateTime;
    }),
  getFirstRouteIndex: publicProcedure
    .input(
      z.object({
        busId: z.number(),
        stopId: z.number().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // This is used to determine the first route index by bus id and stop id
      // specifically both as it is not always zero.
      const res = await routes(ctx.db, input)
        .orderBy((r) => r.index.asc())
        .first();
      return res?.index ?? 0;
    }),
});
