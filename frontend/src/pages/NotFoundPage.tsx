import { Link } from 'react-router'
import { Card } from '../components/ui'
import { useSelection } from '../lib/selection'

export default function NotFoundPage() {
  const { search } = useSelection()
  return (
    <Card title="Page not found">
      <p className="text-muted">There's no page at this address.</p>
      <Link
        to={{ pathname: '/', search }}
        className="mt-2 inline-flex min-h-11 items-center font-medium text-primary"
      >
        Go to the overview →
      </Link>
    </Card>
  )
}
