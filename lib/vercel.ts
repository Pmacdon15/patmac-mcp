const VERCEL_API_URL = "https://api.vercel.com";
const USER_AGENT = "github-signed-commit-mcp/1.0.0";
const MAX_LOG_LINES = 120;
const MAX_LOG_CHARS = 12000;

type EnvType = "encrypted" | "plain" | "sensitive";
type EnvTarget = "production" | "preview" | "development";

interface VercelRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  teamId?: string;
  redactValues?: string[];
}

function getVercelToken(): string {
  const token = process.env.VERCEL_TOKEN?.trim();
  if (!token) {
    throw new Error(
      "VERCEL_TOKEN is not set. Add a Vercel Personal Access Token (scoped to pmacdon15) in Vercel Project Environment Variables and redeploy."
    );
  }
  return token;
}

function resolveTeamId(inputTeamId?: unknown): string | undefined {
  if (typeof inputTeamId === "string" && inputTeamId.trim().length > 0) {
    return inputTeamId.trim();
  }
  const envTeamId = process.env.VERCEL_TEAM_ID?.trim();
  return envTeamId && envTeamId.length > 0 ? envTeamId : undefined;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Invalid or missing required string field: ${field}`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

function redactSecrets(text: string, secrets?: string[]): string {
  if (!secrets || secrets.length === 0) return text;
  let safe = text;
  for (const s of secrets) {
    if (s && s.length > 0) {
      safe = safe.split(s).join("[REDACTED]");
    }
  }
  return safe;
}

function sanitizeEnvVar(raw: Record<string, unknown>) {
  // STRICT SECURITY: Explicitly pick only non-secret metadata fields.
  // Never return value, vsmValue, or legacyValue.
  return {
    id: raw.id ?? null,
    key: raw.key ?? null,
    type: raw.type ?? null,
    target: raw.target ?? null,
    gitBranch: raw.gitBranch ?? null,
    comment: raw.comment ?? null,
    updatedAt: raw.updatedAt ?? null,
  };
}

function summarizeProject(raw: Record<string, unknown>) {
  const latestDeployments = Array.isArray(raw.latestDeployments)
    ? (raw.latestDeployments as Array<Record<string, unknown>>)
    : [];
  const latest = latestDeployments[0];
  return {
    id: raw.id ?? null,
    name: raw.name ?? null,
    framework: raw.framework ?? null,
    rootDirectory: raw.rootDirectory ?? null,
    nodeVersion: raw.nodeVersion ?? null,
    updatedAt: raw.updatedAt ?? null,
    latestDeploymentUrl: latest?.url ? `https://${String(latest.url)}` : null,
    link: raw.link ?? null,
  };
}

async function vercelRequest<T>(options: VercelRequestOptions): Promise<T> {
  const token = getVercelToken();
  const teamId = resolveTeamId(options.teamId);
  const url = new URL(`${VERCEL_API_URL}${options.path}`);

  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
  }
  if (teamId) {
    url.searchParams.set("teamId", teamId);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url.toString(), {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  if (!res.ok) {
    const safeError = redactSecrets(text || res.statusText, [
      token,
      ...(options.redactValues ?? []),
    ]);
    throw new Error(`Vercel API HTTP ${res.status}: ${safeError}`);
  }

  if (!text) {
    return {} as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    return { raw: redactSecrets(text, [token, ...(options.redactValues ?? [])]) } as T;
  }
}

const ENV_TYPE_SCHEMA = {
  type: "string",
  enum: ["encrypted", "plain", "sensitive"],
  description: "Environment variable storage type.",
};

const ENV_TARGET_SCHEMA = {
  type: "array",
  items: { type: "string", enum: ["production", "preview", "development"] },
  description: "Target environments for the variable.",
};

const TEAM_ID_SCHEMA = {
  type: "string",
  description: "Optional Vercel team ID (defaults to VERCEL_TEAM_ID env var).",
};

export const VERCEL_TOOLS = [
  // 1. Projects
  {
    name: "vercel_list_projects",
    description: "Lists Vercel projects with compact metadata.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        search: { type: "string", description: "Optional project name search filter." },
        limit: { type: "number", description: "Max projects to return (default 20)." },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_get_project",
    description: "Gets metadata and settings for a single Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName"],
      properties: {
        projectIdOrName: { type: "string", description: "Project ID or name." },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_create_project",
    description: "Creates a new Vercel project, optionally linked to a GitHub repository.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: {
        name: { type: "string", description: "Project name." },
        framework: { type: "string", description: "Optional framework preset slug." },
        gitRepository: {
          type: "object",
          additionalProperties: false,
          required: ["type", "repo"],
          properties: {
            type: { type: "string", enum: ["github", "gitlab", "bitbucket"] },
            repo: { type: "string", description: "Repository as owner/name." },
          },
        },
        buildCommand: { type: "string" },
        installCommand: { type: "string" },
        outputDirectory: { type: "string" },
        rootDirectory: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_edit_project",
    description: "Updates settings for an existing Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName"],
      properties: {
        projectIdOrName: { type: "string", description: "Project ID or name." },
        framework: { type: "string" },
        buildCommand: { type: "string" },
        installCommand: { type: "string" },
        outputDirectory: { type: "string" },
        rootDirectory: { type: "string" },
        nodeVersion: { type: "string", description: "e.g. 22.x or 20.x" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  // 2. Environment Variables
  {
    name: "vercel_list_env_vars",
    description:
      "Lists environment variable metadata for a Vercel project. Secret values are never fetched or returned.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName"],
      properties: {
        projectIdOrName: { type: "string", description: "Project ID or name." },
        gitBranch: { type: "string", description: "Optional branch filter." },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_add_env_var",
    description:
      "Adds (or upserts) an environment variable on a Vercel project. Never echoes the secret value.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName", "key", "value", "type", "target"],
      properties: {
        projectIdOrName: { type: "string" },
        key: { type: "string" },
        value: { type: "string" },
        type: ENV_TYPE_SCHEMA,
        target: ENV_TARGET_SCHEMA,
        gitBranch: { type: "string" },
        comment: { type: "string" },
        upsert: { type: "boolean", description: "Overwrite if key exists (default false)." },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_edit_env_var",
    description:
      "Edits an existing environment variable on a Vercel project. Never echoes the secret value.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName", "envId"],
      properties: {
        projectIdOrName: { type: "string" },
        envId: { type: "string", description: "Environment variable ID." },
        key: { type: "string" },
        value: { type: "string" },
        type: ENV_TYPE_SCHEMA,
        target: ENV_TARGET_SCHEMA,
        gitBranch: { type: "string" },
        comment: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_delete_env_var",
    description: "Deletes an environment variable from a Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName", "envId"],
      properties: {
        projectIdOrName: { type: "string" },
        envId: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  // 3. Project Domains
  {
    name: "vercel_list_project_domains",
    description: "Lists domains attached to a Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName"],
      properties: {
        projectIdOrName: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_add_project_domain",
    description: "Attaches a custom domain or subdomain to a Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName", "name"],
      properties: {
        projectIdOrName: { type: "string" },
        name: { type: "string", description: "Domain or subdomain name." },
        gitBranch: { type: "string" },
        redirect: { type: "string" },
        redirectStatusCode: { type: "number" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_remove_project_domain",
    description: "Removes a domain from a Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName", "domain"],
      properties: {
        projectIdOrName: { type: "string" },
        domain: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_verify_project_domain",
    description: "Triggers verification of a domain attached to a Vercel project.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectIdOrName", "domain"],
      properties: {
        projectIdOrName: { type: "string" },
        domain: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  // 4. Team Domains & DNS Records
  {
    name: "vercel_list_domains",
    description: "Lists apex domains registered under the Vercel account or team.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "number" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_list_dns_records",
    description: "Lists DNS records for a Vercel-managed domain.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: { type: "string" },
        limit: { type: "number" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_create_dns_record",
    description: "Creates a DNS record for a Vercel-managed domain.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain", "name", "type", "value"],
      properties: {
        domain: { type: "string" },
        name: { type: "string", description: "Subdomain label (or empty string for apex)." },
        type: { type: "string", description: "Record type (A, AAAA, CNAME, TXT, MX, etc.)." },
        value: { type: "string" },
        ttl: { type: "number" },
        mxPriority: { type: "number" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_delete_dns_record",
    description: "Deletes a DNS record from a Vercel-managed domain.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain", "recordId"],
      properties: {
        domain: { type: "string" },
        recordId: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  // 5. Deployments
  {
    name: "vercel_list_deployments",
    description: "Lists recent Vercel deployments with optional project, target, or state filters.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        projectId: { type: "string" },
        target: { type: "string", enum: ["production", "staging"] },
        state: { type: "string" },
        limit: { type: "number" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_get_deployment",
    description: "Gets status and metadata for a Vercel deployment by ID or URL.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["idOrUrl"],
      properties: {
        idOrUrl: { type: "string" },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_trigger_redeploy",
    description: "Triggers a fresh redeployment from an existing Vercel deployment ID.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name", "deploymentId"],
      properties: {
        name: { type: "string", description: "Project name for the deployment URL." },
        deploymentId: { type: "string", description: "Existing deployment ID to redeploy." },
        target: { type: "string", enum: ["production", "staging"] },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
  {
    name: "vercel_get_deployment_logs",
    description: "Fetches recent build/runtime log events for a Vercel deployment (capped for readability).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["idOrUrl"],
      properties: {
        idOrUrl: { type: "string" },
        limit: { type: "number", description: "Max events to return (default 80, max 120)." },
        teamId: TEAM_ID_SCHEMA,
      },
    },
  },
] as const;

export const VERCEL_TOOL_NAMES = new Set<string>(VERCEL_TOOLS.map((t) => t.name));

export async function handleVercelTool(
  toolName: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const teamId = optionalString(args.teamId);

  switch (toolName) {
    // Projects
    case "vercel_list_projects": {
      const data = await vercelRequest<{ projects?: Array<Record<string, unknown>> }>({
        path: "/v10/projects",
        query: {
          search: optionalString(args.search),
          limit: typeof args.limit === "number" ? args.limit : 20,
        },
        teamId,
      });
      return {
        projects: (data.projects ?? []).map(summarizeProject),
      };
    }

    case "vercel_get_project": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const data = await vercelRequest<Record<string, unknown>>({
        path: `/v9/projects/${id}`,
        teamId,
      });
      return summarizeProject(data);
    }

    case "vercel_create_project": {
      const body: Record<string, unknown> = {
        name: requireString(args.name, "name"),
      };
      if (optionalString(args.framework)) body.framework = optionalString(args.framework);
      if (args.gitRepository && typeof args.gitRepository === "object") {
        body.gitRepository = args.gitRepository;
      }
      if (args.buildCommand !== undefined) body.buildCommand = args.buildCommand;
      if (args.installCommand !== undefined) body.installCommand = args.installCommand;
      if (args.outputDirectory !== undefined) body.outputDirectory = args.outputDirectory;
      if (args.rootDirectory !== undefined) body.rootDirectory = args.rootDirectory;

      const data = await vercelRequest<Record<string, unknown>>({
        method: "POST",
        path: "/v11/projects",
        body,
        teamId,
      });
      return summarizeProject(data);
    }

    case "vercel_edit_project": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const body: Record<string, unknown> = {};
      for (const field of [
        "framework",
        "buildCommand",
        "installCommand",
        "outputDirectory",
        "rootDirectory",
        "nodeVersion",
      ]) {
        if (args[field] !== undefined) {
          body[field] = args[field];
        }
      }
      if (Object.keys(body).length === 0) {
        throw new Error("Provide at least one project field to update.");
      }

      const data = await vercelRequest<Record<string, unknown>>({
        method: "PATCH",
        path: `/v9/projects/${id}`,
        body,
        teamId,
      });
      return summarizeProject(data);
    }

    // Environment Variables
    case "vercel_list_env_vars": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const data = await vercelRequest<{ envs?: Array<Record<string, unknown>> }>({
        path: `/v9/projects/${id}/env`,
        query: {
          // Intentionally NEVER pass decrypt=true
          gitBranch: optionalString(args.gitBranch),
        },
        teamId,
      });
      return {
        envs: (data.envs ?? []).map(sanitizeEnvVar),
      };
    }

    case "vercel_add_env_var": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const key = requireString(args.key, "key");
      const value = args.value;
      if (typeof value !== "string") {
        throw new Error("Invalid or missing required string field: value");
      }
      const type = requireString(args.type, "type") as EnvType;
      if (!Array.isArray(args.target) || args.target.length === 0) {
        throw new Error("Field 'target' must be a non-empty array.");
      }
      const target = args.target as EnvTarget[];
      const upsert = args.upsert === true;

      const body: Record<string, unknown> = { key, value, type, target };
      if (optionalString(args.gitBranch)) body.gitBranch = optionalString(args.gitBranch);
      if (optionalString(args.comment)) body.comment = optionalString(args.comment);

      const data = await vercelRequest<Record<string, unknown>>({
        method: "POST",
        path: `/v10/projects/${id}/env`,
        query: { upsert: String(upsert) },
        body,
        teamId,
        redactValues: [value],
      });
      return sanitizeEnvVar(data);
    }

    case "vercel_edit_env_var": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const envId = encodeURIComponent(requireString(args.envId, "envId"));
      const body: Record<string, unknown> = {};
      const redactValues: string[] = [];

      if (optionalString(args.key)) body.key = optionalString(args.key);
      if (typeof args.value === "string") {
        body.value = args.value;
        redactValues.push(args.value);
      }
      if (optionalString(args.type)) body.type = optionalString(args.type);
      if (Array.isArray(args.target) && args.target.length > 0) body.target = args.target;
      if (args.gitBranch !== undefined) body.gitBranch = args.gitBranch;
      if (args.comment !== undefined) body.comment = args.comment;

      if (Object.keys(body).length === 0) {
        throw new Error("Provide at least one environment variable field to update.");
      }

      const data = await vercelRequest<Record<string, unknown>>({
        method: "PATCH",
        path: `/v9/projects/${id}/env/${envId}`,
        body,
        teamId,
        redactValues,
      });
      return sanitizeEnvVar(data);
    }

    case "vercel_delete_env_var": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const envId = encodeURIComponent(requireString(args.envId, "envId"));
      const data = await vercelRequest<Record<string, unknown>>({
        method: "DELETE",
        path: `/v9/projects/${id}/env/${envId}`,
        teamId,
      });
      return { deleted: true, id: data.id ?? envId };
    }

    // Project Domains
    case "vercel_list_project_domains": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      return vercelRequest<Record<string, unknown>>({
        path: `/v9/projects/${id}/domains`,
        teamId,
      });
    }

    case "vercel_add_project_domain": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const body: Record<string, unknown> = {
        name: requireString(args.name, "name"),
      };
      if (optionalString(args.gitBranch)) body.gitBranch = optionalString(args.gitBranch);
      if (optionalString(args.redirect)) body.redirect = optionalString(args.redirect);
      if (typeof args.redirectStatusCode === "number") {
        body.redirectStatusCode = args.redirectStatusCode;
      }
      return vercelRequest<Record<string, unknown>>({
        method: "POST",
        path: `/v10/projects/${id}/domains`,
        body,
        teamId,
      });
    }

    case "vercel_remove_project_domain": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const domain = encodeURIComponent(requireString(args.domain, "domain"));
      await vercelRequest<Record<string, unknown>>({
        method: "DELETE",
        path: `/v9/projects/${id}/domains/${domain}`,
        teamId,
      });
      return { removed: true, domain: args.domain };
    }

    case "vercel_verify_project_domain": {
      const id = encodeURIComponent(requireString(args.projectIdOrName, "projectIdOrName"));
      const domain = encodeURIComponent(requireString(args.domain, "domain"));
      return vercelRequest<Record<string, unknown>>({
        method: "POST",
        path: `/v9/projects/${id}/domains/${domain}/verify`,
        teamId,
      });
    }

    // Team Domains & DNS Records
    case "vercel_list_domains": {
      const data = await vercelRequest<{ domains?: Array<Record<string, unknown>> }>({
        path: "/v5/domains",
        query: { limit: typeof args.limit === "number" ? args.limit : 50 },
        teamId,
      });
      return {
        domains: (data.domains ?? []).map((d) => ({
          name: d.name ?? null,
          verified: d.verified ?? null,
          serviceType: d.serviceType ?? null,
          expiresAt: d.expiresAt ?? null,
          createdAt: d.createdAt ?? null,
        })),
      };
    }

    case "vercel_list_dns_records": {
      const domain = encodeURIComponent(requireString(args.domain, "domain"));
      return vercelRequest<Record<string, unknown>>({
        path: `/v5/domains/${domain}/records`,
        query: { limit: typeof args.limit === "number" ? args.limit : 50 },
        teamId,
      });
    }

    case "vercel_create_dns_record": {
      const domain = encodeURIComponent(requireString(args.domain, "domain"));
      const name = typeof args.name === "string" ? args.name.trim() : "";
      const body: Record<string, unknown> = {
        name,
        type: requireString(args.type, "type").toUpperCase(),
        value: requireString(args.value, "value"),
      };
      if (typeof args.ttl === "number") body.ttl = args.ttl;
      if (typeof args.mxPriority === "number") body.mxPriority = args.mxPriority;

      return vercelRequest<Record<string, unknown>>({
        method: "POST",
        path: `/v2/domains/${domain}/records`,
        body,
        teamId,
      });
    }

    case "vercel_delete_dns_record": {
      const domain = encodeURIComponent(requireString(args.domain, "domain"));
      const recordId = encodeURIComponent(requireString(args.recordId, "recordId"));
      await vercelRequest<Record<string, unknown>>({
        method: "DELETE",
        path: `/v2/domains/${domain}/records/${recordId}`,
        teamId,
      });
      return { deleted: true, recordId: args.recordId };
    }

    // Deployments
    case "vercel_list_deployments": {
      const data = await vercelRequest<{ deployments?: Array<Record<string, unknown>> }>({
        path: "/v6/deployments",
        query: {
          projectId: optionalString(args.projectId),
          target: optionalString(args.target),
          state: optionalString(args.state),
          limit: typeof args.limit === "number" ? args.limit : 20,
        },
        teamId,
      });
      return {
        deployments: (data.deployments ?? []).map((d) => ({
          uid: d.uid ?? null,
          name: d.name ?? null,
          url: d.url ? `https://${String(d.url)}` : null,
          state: d.state ?? null,
          target: d.target ?? null,
          created: d.created ?? null,
          inspectorUrl: d.inspectorUrl ?? null,
        })),
      };
    }

    case "vercel_get_deployment": {
      const idOrUrl = encodeURIComponent(requireString(args.idOrUrl, "idOrUrl"));
      const d = await vercelRequest<Record<string, unknown>>({
        path: `/v13/deployments/${idOrUrl}`,
        teamId,
      });
      return {
        id: d.id ?? null,
        name: d.name ?? null,
        url: d.url ? `https://${String(d.url)}` : null,
        readyState: d.readyState ?? d.status ?? null,
        target: d.target ?? null,
        alias: d.alias ?? null,
        createdAt: d.createdAt ?? null,
        inspectorUrl: d.inspectorUrl ?? null,
      };
    }

    case "vercel_trigger_redeploy": {
      const body: Record<string, unknown> = {
        name: requireString(args.name, "name"),
        deploymentId: requireString(args.deploymentId, "deploymentId"),
      };
      if (optionalString(args.target)) body.target = optionalString(args.target);

      const d = await vercelRequest<Record<string, unknown>>({
        method: "POST",
        path: "/v13/deployments",
        body,
        teamId,
      });
      return {
        id: d.id ?? null,
        name: d.name ?? null,
        url: d.url ? `https://${String(d.url)}` : null,
        readyState: d.readyState ?? d.status ?? null,
        target: d.target ?? null,
        inspectorUrl: d.inspectorUrl ?? null,
      };
    }

    case "vercel_get_deployment_logs": {
      const idOrUrl = encodeURIComponent(requireString(args.idOrUrl, "idOrUrl"));
      const requestedLimit = typeof args.limit === "number" ? args.limit : 80;
      const limit = Math.max(1, Math.min(requestedLimit, MAX_LOG_LINES));
      const data = await vercelRequest<unknown>({
        path: `/v3/deployments/${idOrUrl}/events`,
        teamId,
      });

      const events = Array.isArray(data)
        ? (data as Array<Record<string, unknown>>)
        : [];
      const sliced = events.slice(-limit);
      const lines = sliced.map((ev) => {
        const payload = (ev.payload ?? {}) as Record<string, unknown>;
        const text =
          typeof payload.text === "string"
            ? payload.text
            : typeof ev.text === "string"
              ? ev.text
              : JSON.stringify(ev);
        const type = typeof ev.type === "string" ? ev.type : "event";
        return `[${type}] ${text}`;
      });

      let joined = lines.join("\n");
      const truncated = events.length > limit || joined.length > MAX_LOG_CHARS;
      if (joined.length > MAX_LOG_CHARS) {
        joined = joined.slice(-MAX_LOG_CHARS);
      }

      return {
        totalEvents: events.length,
        returnedEvents: sliced.length,
        truncated,
        logs: joined,
      };
    }

    default:
      throw new Error(`Unknown Vercel tool: ${toolName}`);
  }
}
