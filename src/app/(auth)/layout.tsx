import { AppLogo } from "@/components/shared/app-logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="pt-safe pb-safe pl-safe pr-safe min-h-dvh">
      <div className="flex min-h-dvh flex-col items-center justify-center gap-8 px-5 py-10">
        <AppLogo className="text-xl" />
        <div className="w-full max-w-sm">{children}</div>
      </div>
    </div>
  );
}
