import BrandedLoader from "@/components/ui/BrandedLoader";

export default function NewProjectLoading() {
  return (
    <BrandedLoader
      message="Preparing deployment wizard"
      hint="Checking your GitHub connection and available repositories"
    />
  );
}
