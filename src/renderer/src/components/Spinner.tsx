import { LoaderCircle } from 'lucide-react'
import { classNames } from '../lib/format'

export function Spinner({
  size = 16,
  className
}: {
  size?: number
  className?: string
}): React.JSX.Element {
  return (
    <LoaderCircle
      size={size}
      strokeWidth={1.8}
      className={classNames('spinner', className)}
      aria-hidden="true"
    />
  )
}
