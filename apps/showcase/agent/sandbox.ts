import { defineSandbox } from "eve/sandbox";
import { JustBashSandbox } from "eve/sandbox/just-bash";

/**
 * eve prepares a sandbox for every agent, used or not. The partner has no
 * shell or file tools (`defaultTools: false`), so it gets the in-process
 * one: nothing to start, and the same on a laptop, in CI and on a server.
 * Left to choose for itself, eve picks by what the host has (Docker, a
 * microVM), and a build then depends on the machine it runs on.
 */
export const environment = JustBashSandbox.environment();

export default defineSandbox(() => environment.open());
