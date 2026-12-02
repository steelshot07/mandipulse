// Mobile "More" tab: links to the pages that don't fit in the bottom bar.

import { Link } from 'react-router'
import { Card } from '../components/ui'
import { useSelection } from '../lib/selection'

const LINKS = [
  {
    to: '/analytics',
    title: 'Analytics',
    text: 'Seasonal patterns, rainfall and price, and how volatile each mandi is.',
  },
  {
    to: '/status',
    title: 'Ingestion status',
    text: 'When prices were last updated, and the latest data jobs.',
  },
]

export default function MorePage() {
  const { search } = useSelection()
  return (
    <div className="flex flex-col gap-4">
      <h1>More</h1>
      {LINKS.map((l) => (
        <Link key={l.to} to={{ pathname: l.to, search }} className="block">
          <Card>
            <h2 className="text-primary">{l.title} →</h2>
            <p className="mt-1 text-muted">{l.text}</p>
          </Card>
        </Link>
      ))}
    </div>
  )
}
