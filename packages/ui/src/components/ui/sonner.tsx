import { useTheme } from "../../theme/theme-context"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" aria-hidden="true" />
        ),
        info: (
          <InfoIcon className="size-4" aria-hidden="true" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" aria-hidden="true" />
        ),
        error: (
          <OctagonXIcon className="size-4" aria-hidden="true" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-xl)",
        } as React.CSSProperties
      }
      toastOptions={{
        // MASTER §6: toasts auto-dismiss after 4 s and never steal focus.
        duration: 4000,
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
