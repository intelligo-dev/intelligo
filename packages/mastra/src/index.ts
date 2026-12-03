/**
 * Runs a native Mastra agent call inside an execution. Mastra's types
 * pass through untouched; `@mastra/core` is an optional peer and is never
 * imported, the agent being typed structurally.
 *
 * The runner itself lives in `@intelligo-dev/executions/runner`, where
 * work on any runtime reaches it without this package; these are the
 * same functions under the names this package has always exported.
 */

export {
  ExecutionRefusedError,
  readModel,
  readUsage,
  runWithExecution,
  streamWithExecution,
  type NativeResult,
  type NativeUsage,
  type RunWithExecutionOptions,
} from "@intelligo-dev/executions/runner";
