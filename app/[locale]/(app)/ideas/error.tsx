"use client";

import { RouteError } from "@/components/shared/route-error";

export default function IdeasError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteError error={error} reset={reset} scope="ideas" />;
}
