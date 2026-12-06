'use client';

import React from 'react';
import { Input, Select, Textarea } from '@/components/ui/input';
import { unwrapApiResult } from '@/services/http';
import { updateProject } from '@/services/projectService';
import MobileEditorSheet from './MobileEditorSheet';

export default function MobileProjectEditorSheet({ project, onClose, onSaved }) {
  const handleSave = async (fields) => {
    const name = fields.get('name').trim();
    if (!name) throw new Error('请输入项目名称。');
    const updates = {
      name,
      description: fields.get('description').trim(),
      priority: fields.get('priority'),
      end_date: fields.get('end_date') || null,
    };
    unwrapApiResult(await updateProject(project.id, updates), '保存项目信息失败');
    onSaved(updates);
  };

  return (
    <MobileEditorSheet title="编辑项目信息" onClose={onClose} onSave={handleSave}>
      <label className="block space-y-1">
        <span>项目名称</span>
        <Input name="name" variant="boxed" defaultValue={project.name} required maxLength={255} className="min-h-11" />
      </label>
      <label className="block space-y-1">
        <span>描述</span>
        <Textarea name="description" defaultValue={project.description ?? ''} />
      </label>
      <label className="block space-y-1">
        <span>优先级</span>
        <Select name="priority" variant="boxed" defaultValue={project.priority || 'medium'} className="min-h-11">
          <option value="low">低</option>
          <option value="medium">中</option>
          <option value="high">高</option>
          <option value="urgent">紧急</option>
        </Select>
      </label>
      <label className="block space-y-1">
        <span>截止日期</span>
        <Input
          name="end_date"
          type="date"
          variant="boxed"
          defaultValue={project.end_date?.slice(0, 10) ?? ''}
          className="min-h-11"
        />
      </label>
    </MobileEditorSheet>
  );
}
