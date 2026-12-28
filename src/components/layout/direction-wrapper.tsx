"use client"

import { DirectionProvider } from "@radix-ui/react-direction"
import type * as React from "react"

export function DirectionWrapper({
  dir,
  children,
}: {
  readonly dir: "ltr" | "rtl"
  readonly children: React.ReactNode
}): React.ReactElement {
  return <DirectionProvider dir={dir}>{children}</DirectionProvider>
}
