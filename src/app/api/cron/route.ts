import { connection } from "next/server";
import { cron } from "@/server/http";

export async function GET(req: Request) {
  await connection(); // always run at request time, never prerendered
  return cron(req);
}
