import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import { Layout } from './components/Layout'
import { CardSkeleton } from './components/ui'
import HomePage from './pages/HomePage'

// Home is the landing page and loads eagerly; the rest are split into their own chunks.
const ForecastPage = lazy(() => import('./pages/ForecastPage'))
const ExplorerPage = lazy(() => import('./pages/ExplorerPage'))
const AccuracyPage = lazy(() => import('./pages/AccuracyPage'))
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'))
const StatusPage = lazy(() => import('./pages/StatusPage'))
const MorePage = lazy(() => import('./pages/MorePage'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<CardSkeleton lines={6} />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/forecast" element={<ForecastPage />} />
          <Route path="/explore" element={<ExplorerPage />} />
          <Route path="/accuracy" element={<AccuracyPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/status" element={<StatusPage />} />
          <Route path="/more" element={<MorePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </Layout>
  )
}
