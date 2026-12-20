import { Modal } from '@/components/ui/new/modal'
import { cn } from '@/lib/utils'

type DialogProps = React.ComponentProps<typeof Modal>

const Dialog = ({ ...props }: DialogProps) => {
  return <Modal {...props} />
}

interface DialogContentProps extends React.ComponentProps<typeof Modal.Content> {
  align?: 'center' | 'top'
}

const DialogContent = ({ className, children, align = 'center', ...props }: DialogContentProps) => {
  return (
    <Modal.Content
      className={cn(
        // Mobile: vertical bottom sheet. Desktop: centered dialog.
        'fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none',
        'max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-3xl rounded-b-none border-0 border-t border-border bg-background p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg',
        'md:inset-0 md:m-auto md:max-h-[calc(100svh-2rem)] md:w-[calc(100%-2rem)] md:max-w-md md:rounded-3xl md:border md:p-5',
        'backdrop:bg-black/20 backdrop:backdrop-blur-sm',
        'transition-[translate,scale,opacity] duration-300 ease-out backdrop:transition-[opacity,backdrop-filter] backdrop:duration-300 motion-reduce:transition-none motion-reduce:backdrop:transition-none',
        // Snap to the closed position on mount so the open frame animates from it
        // instead of transitioning into the closed state first.
        'data-[status=initial]:transition-none data-[status=initial]:backdrop:transition-none',
        // Mobile closed state slides the whole sheet off-screen (no extra fade).
        'not-data-[status=open]:translate-y-full not-data-[status=open]:duration-200',
        // Desktop closed state is a subtle scale + fade.
        'md:not-data-[status=open]:translate-y-2 md:not-data-[status=open]:scale-95 md:not-data-[status=open]:opacity-0 md:not-data-[status=open]:duration-150',
        'not-data-[status=open]:backdrop:opacity-0',
        align === 'top' && 'md:mt-4',
        className,
      )}
      {...props}
    >
      <div aria-hidden="true" className="mx-auto mb-3 h-1 w-9 shrink-0 rounded-full bg-foreground/15 md:hidden" />
      {children}
    </Modal.Content>
  )
}

const DialogTrigger = Modal.Trigger

const DialogClose = Modal.Close

const DialogTitle = ({ children, className, ...props }: React.ComponentProps<typeof Modal.Title>) => {
  return (
    <Modal.Title className={cn('pb-2 font-semibold', className)} {...props}>
      {children}
    </Modal.Title>
  )
}

const DialogDescription = ({ children, className, ...props }: React.ComponentProps<typeof Modal.Description>) => {
  return (
    <Modal.Description className={cn('pb-2', className)} {...props}>
      {children}
    </Modal.Description>
  )
}

const DialogActions = ({ className, children, ...props }: React.ComponentPropsWithRef<'div'>) => (
  <div className={cn('flex flex-col gap-2 pt-4 sm:flex-row sm:justify-start', className)} {...props}>
    {children}
  </div>
)

const CompoundDialog = Object.assign(Dialog, {
  Content: DialogContent,
  Title: DialogTitle,
  Description: DialogDescription,
  Actions: DialogActions,
  Trigger: DialogTrigger,
  Close: DialogClose,
})

export { CompoundDialog as Dialog }
