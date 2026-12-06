'use client';

import React from 'react';
import { FiCheckCircle } from 'react-icons/fi';
import { PanelSection } from '@/components/layout/PanelSection';

const parseSuccessCriteria = (rawMetrics) => {
  if (typeof rawMetrics === 'string') {
    try {
      const parsed = JSON.parse(rawMetrics);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Fallback to newline splitting for plain text metrics.
    }
    return rawMetrics
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  if (Array.isArray(rawMetrics)) {
    return rawMetrics;
  }
  return [];
};

const KeyGoals = ({ project }) => {
  const successCriteria = parseSuccessCriteria(project?.success_metrics);

  if (!successCriteria || successCriteria.length === 0) {
    return null;
  }

  return (
    <PanelSection title="成功指标">
      <ul className="divide-y divide-rule font-sans">
        {successCriteria.map((metric, index) => (
          <li key={index} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
            <FiCheckCircle className="mt-1 h-4 w-4 shrink-0 text-moss" />
            <span className="text-sm leading-6 text-ink-body">{metric}</span>
          </li>
        ))}
      </ul>
    </PanelSection>
  );
};

export default KeyGoals;
