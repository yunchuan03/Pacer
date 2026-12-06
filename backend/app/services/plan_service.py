from datetime import datetime, date
from typing import List, Dict, Any

from sqlalchemy.orm import Session

from app.db.models import ProjectDB, TaskDB
from app.db.repositories.project import ProjectRepository
from app.models.common import Priority, ProjectStatus, TaskStatus


class PlanService:
    def __init__(self, db_session: Session):
        self.project_repo = ProjectRepository(db_session)

    def calculate_overload_index(self, user_id: int, avg_daily_available_hours: float) -> float:
        projects = self.project_repo.get_by_user(user_id=user_id)
        total_workload_factor = 0.0
        for project in projects:
            if project.status == ProjectStatus.IN_PROGRESS and project.end_date:
                days_remaining = (project.end_date - date.today()).days
                if days_remaining > 0:
                    total_hours_remaining = self._get_project_hours_remaining(project)
                    total_workload_factor += total_hours_remaining / days_remaining

        if avg_daily_available_hours <= 0:
            return 999.0 if total_workload_factor > 0 else 0.0

        overload_index = (total_workload_factor / avg_daily_available_hours) * 100
        return round(overload_index, 2)

    def _get_project_hours_remaining(self, project: ProjectDB) -> float:
        return sum(
            float(task.estimated_hours or 0)
            for task in (project.tasks or [])
            if task.status != TaskStatus.COMPLETED
        )

    def calculate_daily_criticality_score(self, project: ProjectDB, weights: Dict[str, float]) -> float:
        priority_map = {Priority.URGENT: 4, Priority.HIGH: 3, Priority.MEDIUM: 2, Priority.LOW: 1}
        importance_value = priority_map.get(project.priority, 1)

        if project.end_date:
            days_remaining = (project.end_date - date.today()).days
            urgency_value = (1.0 / days_remaining) if days_remaining > 0 else 2.0
        else:
            urgency_value = 0.0

        w_imp = weights.get('importance', 0.5)
        w_urg = weights.get('urgency', 0.5)

        criticality_score = (w_imp * importance_value) + (w_urg * urgency_value)
        return float(criticality_score)

    def triage_projects(self, user_id: int, weights: Dict[str, float]) -> Dict[str, List[Any]]:
        projects = self.project_repo.get_user_projects(user_id=user_id, status=ProjectStatus.IN_PROGRESS.value)
        
        scored_projects = []
        for project in projects:
            score = self.calculate_daily_criticality_score(project, weights)
            scored_projects.append((project, score))

        scored_projects.sort(key=lambda x: x[1], reverse=True)

        triage = {
            "core_sprint": [],
            "steady_maintenance": [],
            "strategic_pause": []
        }

        for project, score in scored_projects:
            if project.priority == Priority.LOW:
                triage["strategic_pause"].append(project)
            elif len(triage["core_sprint"]) < 2: # Top 1-2 projects for sprint
                triage["core_sprint"].append(project)
            else:
                triage["steady_maintenance"].append(project)

        return triage