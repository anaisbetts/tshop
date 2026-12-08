import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type ReactNode } from 'react'

import type { Mode } from './Chrome.tsx'
import { WeeklyActivityChart, type CategoryFilter } from './StatsCharts.tsx'
import { STATS_EMPTY, STATS_LOW_VOLUME, STATS_SAMPLE } from './statsData.ts'
import { InstallFailuresCard } from './StatsFailures.tsx'
import { RawDatasetExplorer } from './StatsTransparency.tsx'

const meta = {
  title: 'Public Stats/Sections',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

/** Store-wide 12-week stacked bar chart showing Completed Downloads (Day) and Failed Installs (Night). */
export const WeeklyActivity: Story = {
  render: () => <WeeklyActivitySpecimen />,
}

/** Dedicated Failed installs diagnostics card: by canonical reason (Day), by coarse Android OS & build info (Night), and empty launch state. */
export const FailedInstalls: Story = {
  render: () => (
    <>
      <SectionStage mode="day">
        <InstallFailuresCard dataset={STATS_SAMPLE} initialTab="reasons" />
      </SectionStage>
      <SectionStage mode="night">
        <InstallFailuresCard dataset={STATS_SAMPLE} initialTab="builds" />
      </SectionStage>
      <SectionStage mode="day">
        <InstallFailuresCard dataset={STATS_EMPTY} />
      </SectionStage>
    </>
  ),
}

/** Weekly completions ledger, weekly failed installs ledger, and raw `stats.json` inspector. */
export const RawDatasetInspector: Story = {
  render: () => (
    <>
      <SectionStage mode="day">
        <RawDatasetExplorer dataset={STATS_SAMPLE} initialTab="failures" />
      </SectionStage>
      <SectionStage mode="night">
        <RawDatasetExplorer dataset={STATS_LOW_VOLUME} initialTab="json" />
      </SectionStage>
    </>
  ),
}

function WeeklyActivitySpecimen() {
  const [dayCategory, setDayCategory] = useState<CategoryFilter>('All')
  const [nightCategory, setNightCategory] = useState<CategoryFilter>('All')

  return (
    <>
      <SectionStage mode="day">
        <WeeklyActivityChart
          dataset={STATS_SAMPLE}
          category={dayCategory}
          onCategoryChange={setDayCategory}
          initialMetricMode="downloads"
        />
      </SectionStage>
      <SectionStage mode="night">
        <WeeklyActivityChart
          dataset={STATS_SAMPLE}
          category={nightCategory}
          onCategoryChange={setNightCategory}
          initialMetricMode="failures"
        />
      </SectionStage>
    </>
  )
}

function SectionStage({ mode, children }: { mode: Mode; children: ReactNode }) {
  return (
    <div className="ts-root ts-web" data-mode={mode} style={{ minHeight: 'auto', paddingBlock: 24 }}>
      <div className="ts-web__inner">{children}</div>
    </div>
  )
}
