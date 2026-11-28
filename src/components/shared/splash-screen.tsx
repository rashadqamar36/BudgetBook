import { AppLogo } from "./app-logo";

export function SplashScreen() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <AppLogo className="animate-pulse" />
    </div>
  );
}
