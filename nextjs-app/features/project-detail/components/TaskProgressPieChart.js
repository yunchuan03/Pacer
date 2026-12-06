'use client';

import React, { useState } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Sector } from 'recharts';
import { PanelSection } from '@/components/layout/PanelSection';

const renderActiveShape = (props) => {
  const { cx, cy, innerRadius, outerRadius, startAngle, endAngle, fill } = props;

  return (
    <g>
      <Sector
        cx={cx}
        cy={cy}
        innerRadius={innerRadius - 2}
        outerRadius={outerRadius + 6}
        startAngle={startAngle}
        endAngle={endAngle}
        fill={fill}
        cornerRadius={2}
      />
    </g>
  );
};

const TaskProgressPieChart = ({ project }) => {
  const { completed_tasks = 0, in_progress_tasks = 0, pending_tasks = 0 } = project;
  const [activeIndex, setActiveIndex] = useState(null);

  const totalTasks = completed_tasks + in_progress_tasks + pending_tasks;

  const data = [
    { name: '已完成', value: completed_tasks, color: '#4E6E52' },
    { name: '进行中', value: in_progress_tasks, color: '#3D5A6C' },
    { name: '待处理', value: pending_tasks, color: '#E3DFD7' },
  ].filter((item) => item.value > 0);

  const activeData = activeIndex !== null ? data[activeIndex] : null;

  return (
    <PanelSection title="任务进度">
      {totalTasks === 0 ? (
        <div className="rounded-sm border border-dashed border-rule bg-paper-muted px-4 py-8 text-center text-sm text-ink-muted">
          尚无任务
        </div>
      ) : (
        <div className="min-w-0 space-y-4 font-sans">
          <div className="h-[200px] min-w-0">
            <ResponsiveContainer>
              <PieChart>
                <Pie
                  activeIndex={activeIndex}
                  activeShape={renderActiveShape}
                  data={data}
                  cx="50%"
                  cy="50%"
                  innerRadius="64%"
                  outerRadius="84%"
                  dataKey="value"
                  paddingAngle={4}
                  cornerRadius={2}
                  onMouseEnter={(_, index) => setActiveIndex(index)}
                  onMouseLeave={() => setActiveIndex(null)}
                >
                  {data.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} stroke={entry.color} />
                  ))}
                </Pie>
                <g>
                  {activeData ? (
                    <>
                      <text
                        x="50%"
                        y="50%"
                        dy="-0.55em"
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="text-xs font-medium"
                        style={{ fill: '#858078' }}
                      >
                        {activeData.name}
                      </text>
                      <text
                        x="50%"
                        y="50%"
                        dy="0.75em"
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="font-mono text-xl font-semibold tabular-nums"
                        style={{ fill: '#23211E' }}
                      >
                        {`${activeData.value}/${totalTasks}`}
                      </text>
                    </>
                  ) : (
                    <>
                      <text
                        x="50%"
                        y="50%"
                        dy="-0.75em"
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="text-xs"
                        style={{ fill: '#858078' }}
                      >
                        已完成 / 总任务
                      </text>
                      <text
                        x="50%"
                        y="50%"
                        dy="0.65em"
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="font-mono text-2xl font-semibold tabular-nums"
                        style={{ fill: '#23211E' }}
                      >
                        {`${completed_tasks}/${totalTasks}`}
                      </text>
                    </>
                  )}
                </g>
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="divide-y divide-rule">
            {data.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between py-2 text-sm text-ink-body"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span>{item.name}</span>
                </div>
                <span className="font-mono font-semibold tabular-nums text-ink">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </PanelSection>
  );
};

export default TaskProgressPieChart;
