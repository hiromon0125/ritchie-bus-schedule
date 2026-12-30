import { all, or, not } from "@prisma/orm-postgres/orm-client";
import _ from "lodash";
import { z } from "zod";
import type { Bus, ServiceInformation } from "~/server/models";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";

type MergedServiceInfo = Omit<ServiceInformation, "busId"> & {
  buses?: Bus[];
  busIds: Bus["id"][];
};

export const serviceInfoRouter = createTRPCRouter({
  getAll: publicProcedure
    .input(
      z
        .object({
          includeRelatedBus: z.boolean().optional(),
          busId: z.number().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const rows: (ServiceInformation & { bus?: Bus | null })[] =
        await ctx.db.orm.public.ServiceInformation.with(
          (q) => input?.busId !== undefined && q.where({ busId: input.busId }),
        )
          .with((q) => input?.includeRelatedBus === true && q.include("bus"))
          .orderBy((i) => i.createdAt.desc())
          .all();
      const savedServiceInfo = _.groupBy(rows, "title");
      const serviceInfos = Object.entries(savedServiceInfo).map(([_, info]) => {
        const buses = info
          .map((i) => ({ bus: i.bus, id: i.busId }))
          .reduce(
            (acc, bus) => {
              if (bus.bus) acc.buses.push(bus.bus);
              acc.busIds.push(bus.id);
              return acc;
            },
            { buses: [], busIds: [] } as {
              buses: (Bus | null)[];
              busIds: (Bus["id"] | null)[];
            },
          );
        const fin: Partial<(typeof info)[0]> & MergedServiceInfo = {
          ...info[0]!,
          busIds: buses.busIds.filter((i) => i != null),
          buses: buses.buses.filter((i) => i != null),
        };
        delete fin.bus;
        if (!input?.includeRelatedBus) delete fin.buses;
        return fin;
      });
      return serviceInfos;
    }),
  getCount: publicProcedure.query(async ({ ctx }) => {
    return (
      await ctx.db.orm.public.ServiceInformation.select("title")
        .distinct("title")
        .all()
    ).length;
  }),
  createServiceInfo: publicProcedure
    .input(
      z.array(
        z.object({
          title: z.string(),
          buses: z.array(z.string()),
          content: z.string(),
          hash: z.string(),
          timestamp: z.number(), // Unix timestamp
          isNew: z.boolean(),
        }),
      ),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.every((i) => !i.isNew)) {
        return await Promise.allSettled([
          ctx.db.orm.public.ServiceInformation.where(all()).updateAndCount({
            isNew: false,
          }),
        ]);
      }
      const busNames = input.map((i) => i.buses).flat();
      const busNamesToSearch = [
        ...busNames.map((name) => name.replace(/^\d+\s+/, "")),
        ...busNames.map((name) => `${name.replace(/^\d+\s+/, "")} Shuttle`), // Campus Connection Shuttle can be mentioned as Campus Connection
      ];
      // New service info reference the bus id directly
      const rawBusNumber = _.uniq(
        input
          .map((i) => i.buses.map((b) => z.coerce.number().safeParse(b.trim())))
          .flat()
          .filter((b) => b.success)
          .map((b) => b.data),
      );
      const buses = await ctx.db.orm.public.Bus.where((b) =>
        or(b.name.in(busNamesToSearch), b.id.in(rawBusNumber)),
      )
        .select("id", "name")
        .all();
      const busIds = buses.reduce(
        (acc, bus) => {
          acc[bus.name] = bus.id;
          acc[bus.id.toString()] = bus.id; // Add the raw number as a string
          if (bus.name.endsWith(" Shuttle"))
            acc[bus.name.replace(" Shuttle", "")] = bus.id; // Add the name without Shuttle
          return acc;
        },
        {} as Record<string, number>,
      );
      const mut = await Promise.allSettled([
        ctx.db.orm.public.ServiceInformation.createAll(
          input
            .map((serviceInfo) =>
              serviceInfo.buses.length === 0
                ? {
                    busId: null,
                    title: serviceInfo.title,
                    content: serviceInfo.content,
                    hash: serviceInfo.hash,
                    isNew: true,
                  }
                : serviceInfo.buses.map((b) => ({
                    title: serviceInfo.title,
                    content: serviceInfo.content,
                    hash: serviceInfo.hash,
                    isNew: true,
                    busId: busIds[b.trim()] ?? null,
                  })),
            )
            .flat(),
        ),
        ctx.db.orm.public.ServiceInformation.where((s) =>
          not(s.hash.in(input.map((i) => i.hash))),
        ).deleteAndCount(),
      ]);

      return mut;
    }),
});
