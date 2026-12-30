// Keep the error codes exposed by the previous single-row mutations.
export function requiredRow<T>(
  row: T | null,
  operation: "update" | "delete",
): T {
  if (row === null) {
    const action = operation === "update" ? "an update" : "a delete";
    throw Object.assign(new Error(`No record was found for ${action}.`), {
      code: "P2025",
    });
  }
  return row;
}

export function rethrowMutationError(error: unknown): never {
  if (error instanceof Error) {
    if ("sqlState" in error) {
      if (error.sqlState === "23505")
        throw Object.assign(error, { code: "P2002" });
      if (error.sqlState === "23503")
        throw Object.assign(error, { code: "P2003" });
    }
    if ("code" in error && error.code === "ORM.RELATION_ROW_MISSING") {
      throw Object.assign(new Error(error.message, { cause: error }), {
        code: "P2025",
      });
    }
  }
  throw error;
}
