import { handle } from "@/server/http";

type Ctx = { params: Promise<{ path?: string[] }> };
const route = async (req: Request, ctx: Ctx) => handle(req, (await ctx.params).path ?? []);

export const GET = route;
export const POST = route;
