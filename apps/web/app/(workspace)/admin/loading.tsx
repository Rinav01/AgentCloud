import BrandedLoader from "@/components/ui/BrandedLoader";

export default function AdminLoading() {
  return (
    <BrandedLoader
      message="Verifying administrator access"
      hint="Loading platform telemetry"
    />
  );
}
