import { invoke } from "@tauri-apps/api/core";

export type ApiType = "chat-completions" | "responses" | "messages";
export interface CredentialGrant {
  agentId: string;
  envName: string;
  overrideExisting: boolean;
}
export interface Credential {
  id: string;
  label: string;
  provider: string;
  purpose?: "authentication";
  endpoint: string;
  apiType: string;
  models: string[];
  revision: string;
  /** Address/format identity from the backend; absent for non-service keys. */
  fingerprint?: string;
  /** Legacy records have no service revision to compare after a key change. */
  rotated?: boolean;
  complete: boolean;
  deleting: boolean;
  grants: CredentialGrant[];
}
export interface CredentialInput {
  id: string | null;
  label: string;
  provider: string;
  endpoint: string;
  apiType: string;
  key: string;
  models: string[];
}
export interface ServiceSelection {
  id: string;
  model: string;
}
export type ServiceEditRequest = Pick<Credential, "id" | "revision"> & {
  agentId: string;
};
export type ExpectedService = Pick<
  Credential,
  "revision" | "label" | "provider"
>;

export function preservesLegacyService(
  saved: Credential | null,
  draft: CredentialInput,
): boolean {
  return (
    saved != null &&
    !saved.complete &&
    saved.endpoint === draft.endpoint &&
    saved.apiType === draft.apiType &&
    saved.models.length === draft.models.length &&
    saved.models.every((model, index) => model === draft.models[index])
  );
}
export interface ServiceIdentity extends ServiceSelection {
  fingerprint: string;
}
interface ServiceEndpointRule {
  apiType: string;
  requiredPathSuffix: string;
  allowedExactEndpoints: string[];
}
export interface ServiceCapability {
  apiTypes: string[];
  validatedApiTypes: string[];
  selectionScope: string;
  unavailableReason: string | null;
  endpointRules?: ServiceEndpointRule[];
}
export const getServiceCapabilities = (
  agentId: string,
  forNewConversation = false,
) =>
  invoke<ServiceCapability>("service_capabilities", {
    agentId,
    ...(forNewConversation ? { forNewConversation: true } : {}),
  });

const changeEvent = "credentials-changed";
export function subscribeCredentialChanges(callback: () => void): () => void {
  window.addEventListener(changeEvent, callback);
  return () => window.removeEventListener(changeEvent, callback);
}
export const listCredentials = () => invoke<Credential[]>("credential_list");
export async function saveCredential(
  input: CredentialInput & { expectedService?: ExpectedService },
): Promise<Credential> {
  const result = await invoke<Credential>("credential_save", { input });
  window.dispatchEvent(new Event(changeEvent));
  return result;
}
export async function deleteCredential(
  id: string,
  expected: ExpectedService,
): Promise<void> {
  await invoke("credential_delete", { id, expected });
  window.dispatchEvent(new Event(changeEvent));
}

export async function revokeCredential(
  id: string,
  agentId: string,
  envName: string,
): Promise<void> {
  await invoke("credential_revoke", { id, agentId, envName });
  window.dispatchEvent(new Event(changeEvent));
}

export type ApiSource =
  | { kind: "saved"; id: string; revision: string }
  | { kind: "draft"; input: CredentialInput; revision?: string };
export interface ApiInput {
  requestId: string;
  source: ApiSource;
  model: string | null;
}
export interface ApiResult {
  requestId: string;
  status: "success" | "failed" | "cancelled";
  message: string;
  models: string[];
  responseText?: string;
  latencyMs?: number;
}
export const computeChangeEvent = "compute-resources-changed";

async function diagnostic(command: "api_models" | "api_test", input: ApiInput) {
  const { source } = input;
  const saved =
    source.kind === "saved" || (!!source.input.id && !source.input.key.trim());
  const result = await invoke<ApiResult>(command, { input });
  // The backend alone interprets a refusal and may have paused this service.
  // Refresh the local permission snapshot, never the edited credentials.
  if (
    saved &&
    result.status === "failed" &&
    result.requestId === input.requestId
  )
    window.dispatchEvent(new Event(computeChangeEvent));
  return result;
}
export const fetchApiModels = (input: ApiInput) =>
  diagnostic("api_models", input);
export const testApi = (input: ApiInput) => diagnostic("api_test", input);
export const cancelApiRequest = (requestId: string) =>
  invoke<boolean>("api_test_cancel", { requestId });

/** Owns only an explicit diagnostic, with no automatic retries or retained keys. */
export class ApiRequestScope {
  private active: { id: string; cancelRequested: boolean } | null = null;
  constructor(private readonly cancelRequest = cancelApiRequest) {}
  async run(
    request: (id: string) => Promise<ApiResult>,
    receive: (result: ApiResult | null) => void,
    fail: (reason: unknown) => void,
  ): Promise<void> {
    if (this.active) return;
    const operation = { id: crypto.randomUUID(), cancelRequested: false };
    this.active = operation;
    try {
      const result = await request(operation.id);
      if (this.active === operation) {
        if (result.requestId !== operation.id)
          throw new Error("Unexpected diagnostic result");
        // A discarded result settles the UI without claiming remote cancellation.
        receive(
          operation.cancelRequested && result.status !== "cancelled"
            ? null
            : result,
        );
      }
    } catch (error) {
      if (this.active === operation) {
        if (operation.cancelRequested) receive(null);
        else fail(error);
      }
    } finally {
      if (this.active === operation) this.active = null;
    }
  }
  async cancel(onUnconfirmed?: () => void): Promise<boolean> {
    const operation = this.active;
    if (!operation) return true;
    operation.cancelRequested = true;
    let confirmed = false;
    try {
      confirmed = await this.cancelRequest(operation.id);
    } catch {
      // The request may still settle after a failed cancellation call.
    }
    if (confirmed || this.active !== operation) return true;
    onUnconfirmed?.();
    return false;
  }
  invalidate(): void {
    const operation = this.active;
    this.active = null;
    if (operation) void this.cancelRequest(operation.id).catch(() => undefined);
  }
}
