import { z } from "zod";

const FrontendEnvSchema = z.object({
  NEXT_PUBLIC_BACKEND_URL: z
    .string()
    .optional()
    .default("")
    .refine(
      (val) => !val || val.startsWith("http://") || val.startsWith("https://"),
      {
        message:
          "NEXT_PUBLIC_BACKEND_URL must start with http:// or https:// when set (leave empty for same-origin Next.js rewrites).",
      }
    ),
  NEXT_PUBLIC_APPS_DOMAIN: z.string().optional().default("localhost"),
});

export type FrontendEnv = z.infer<typeof FrontendEnvSchema>;

export function validateFrontendEnv(
  raw: Record<string, string | undefined> = {
    NEXT_PUBLIC_BACKEND_URL: process.env.NEXT_PUBLIC_BACKEND_URL,
    NEXT_PUBLIC_APPS_DOMAIN: process.env.NEXT_PUBLIC_APPS_DOMAIN,
  }
): FrontendEnv {
  const parsed = FrontendEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `- ${i.path.join(".") || "env"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid AgentCloud frontend environment configuration:\n${details}`);
  }
  return parsed.data;
}

export const frontendEnv = validateFrontendEnv();

