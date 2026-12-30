import type { FieldOutputTypes } from "~/prisma/contract.d.js";
type Row<T> = { -readonly [K in keyof T]: T[K] };
export type Bus = Row<FieldOutputTypes["public"]["Bus"]>;
export type Stops = Row<FieldOutputTypes["public"]["Stops"]>;
export type Routes = Row<FieldOutputTypes["public"]["Routes"]>;
export type FavoriteStop = Row<FieldOutputTypes["public"]["FavoriteStop"]>;
export type FavoriteBus = Row<FieldOutputTypes["public"]["FavoriteBus"]>;
export type BusOperatingDay = Row<
  FieldOutputTypes["public"]["BusOperatingDay"]
>;
export type ServiceInformation = Row<
  FieldOutputTypes["public"]["ServiceInformation"]
>;
