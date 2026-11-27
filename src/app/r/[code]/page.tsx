import type { Metadata } from "next";
import { Suspense } from "react";
import { Game } from "@/components/game";

export const metadata: Metadata = { title: "Room", robots: { index: false } };

export default function RoomPage({ params }: PageProps<"/r/[code]">) {
  return (
    <Suspense fallback={<div className="mx-auto mt-24 h-72 max-w-md animate-pulse rounded-3xl bg-surface-2" />}>
      <Room params={params} />
    </Suspense>
  );
}

async function Room({ params }: { params: PageProps<"/r/[code]">["params"] }) {
  const { code } = await params;
  return <Game code={code.toUpperCase()} />;
}
