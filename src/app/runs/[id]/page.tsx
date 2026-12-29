import { RunInspector } from "@/components/mission-control/run-inspector"

export default async function RunDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly id: string }>
}) {
  const { id } = await params
  return <RunInspector runId={id} />
}
