"""
用户偏好模型使用示例
展示各种典型用户场景的配置方法
"""

from datetime import time
from user_preferences_improved import (
    UserPreferencesV2, DayPreferences, WorkTimeSlot, BreakTimeSlot
)

def create_office_worker_preferences(user_id: int) -> UserPreferencesV2:
    """创建典型办公室工作者的偏好设置"""
    
    # 工作日配置（周一到周五）
    workday_preferences = []
    for day in range(1, 6):  # 周一到周五
        workday_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(9, 0),
                    end_time=time(12, 0),
                    description="上午工作时间"
                ),
                WorkTimeSlot(
                    start_time=time(13, 30),
                    end_time=time(18, 0),
                    description="下午工作时间"
                )
            ],
            break_slots=[
                BreakTimeSlot(
                    start_time=time(12, 0),
                    end_time=time(13, 30),
                    break_type="lunch",
                    is_flexible=False
                ),
                BreakTimeSlot(
                    start_time=time(15, 30),
                    end_time=time(15, 45),
                    break_type="coffee",
                    is_flexible=True
                )
            ],
            max_daily_hours=7.5
        ))
    
    # 周末配置
    weekend_preferences = []
    for day in range(6, 8):  # 周六、周日
        weekend_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=False,
            work_slots=[],
            break_slots=[],
            max_daily_hours=0.0
        ))
    
    return UserPreferencesV2(
        user_id=user_id,
        daily_preferences=workday_preferences + weekend_preferences,
        default_task_duration=1.0,
        auto_schedule_enabled=True
    )

def create_freelancer_preferences(user_id: int) -> UserPreferencesV2:
    """创建自由职业者的偏好设置"""
    
    daily_preferences = []
    
    # 周一到周五：灵活工作时间
    for day in range(1, 6):
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(10, 0),
                    end_time=time(12, 30),
                    description="上午专注时间"
                ),
                WorkTimeSlot(
                    start_time=time(14, 0),
                    end_time=time(17, 0),
                    description="下午客户时间"
                ),
                WorkTimeSlot(
                    start_time=time(20, 0),
                    end_time=time(22, 0),
                    description="晚上学习时间"
                )
            ],
            break_slots=[
                BreakTimeSlot(
                    start_time=time(12, 30),
                    end_time=time(14, 0),
                    break_type="lunch",
                    is_flexible=True
                ),
                BreakTimeSlot(
                    start_time=time(17, 0),
                    end_time=time(18, 0),
                    break_type="exercise",
                    is_flexible=True
                )
            ],
            max_daily_hours=7.5
        ))
    
    # 周六：半天工作
    daily_preferences.append(DayPreferences(
        day_of_week=6,
        is_workday=True,
        work_slots=[
            WorkTimeSlot(
                start_time=time(10, 0),
                end_time=time(14, 0),
                description="周六上午工作"
            )
        ],
        break_slots=[],
        max_daily_hours=4.0
    ))
    
    # 周日：休息
    daily_preferences.append(DayPreferences(
        day_of_week=7,
        is_workday=False,
        work_slots=[],
        break_slots=[],
        max_daily_hours=0.0
    ))
    
    return UserPreferencesV2(
        user_id=user_id,
        daily_preferences=daily_preferences,
        default_task_duration=2.0,
        auto_schedule_enabled=True
    )

def create_student_preferences(user_id: int) -> UserPreferencesV2:
    """创建学生的偏好设置"""
    
    daily_preferences = []
    
    # 周一到周五：学习日
    for day in range(1, 6):
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(8, 0),
                    end_time=time(11, 30),
                    description="上午课程时间"
                ),
                WorkTimeSlot(
                    start_time=time(14, 0),
                    end_time=time(16, 30),
                    description="下午自习时间"
                ),
                WorkTimeSlot(
                    start_time=time(19, 0),
                    end_time=time(21, 30),
                    description="晚上复习时间"
                )
            ],
            break_slots=[
                BreakTimeSlot(
                    start_time=time(11, 30),
                    end_time=time(14, 0),
                    break_type="lunch_rest",
                    is_flexible=True
                ),
                BreakTimeSlot(
                    start_time=time(16, 30),
                    end_time=time(17, 30),
                    break_type="exercise",
                    is_flexible=True
                )
            ],
            max_daily_hours=8.0
        ))
    
    # 周末：复习和休息
    for day in range(6, 8):
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(9, 0),
                    end_time=time(12, 0),
                    description="周末学习时间"
                ),
                WorkTimeSlot(
                    start_time=time(15, 0),
                    end_time=time(17, 0),
                    description="复习时间"
                )
            ],
            break_slots=[],
            max_daily_hours=5.0
        ))
    
    return UserPreferencesV2(
        user_id=user_id,
        daily_preferences=daily_preferences,
        default_task_duration=1.5,
        auto_schedule_enabled=True
    )

def create_night_owl_preferences(user_id: int) -> UserPreferencesV2:
    """创建夜猫子类型用户的偏好设置"""
    
    daily_preferences = []
    
    # 工作日：晚起晚睡
    for day in range(1, 6):
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(11, 0),
                    end_time=time(14, 0),
                    description="上午工作时间"
                ),
                WorkTimeSlot(
                    start_time=time(15, 30),
                    end_time=time(19, 0),
                    description="下午高效时间"
                ),
                WorkTimeSlot(
                    start_time=time(21, 0),
                    end_time=time(23, 30),
                    description="夜间专注时间"
                )
            ],
            break_slots=[
                BreakTimeSlot(
                    start_time=time(14, 0),
                    end_time=time(15, 30),
                    break_type="lunch",
                    is_flexible=True
                ),
                BreakTimeSlot(
                    start_time=time(19, 0),
                    end_time=time(21, 0),
                    break_type="dinner_rest",
                    is_flexible=True
                )
            ],
            max_daily_hours=9.0,
            notes="夜间工作效率最高"
        ))
    
    # 周末：更灵活的时间
    for day in range(6, 8):
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(14, 0),
                    end_time=time(18, 0),
                    description="下午工作"
                ),
                WorkTimeSlot(
                    start_time=time(22, 0),
                    end_time=time(1, 0),  # 跨天工作
                    description="深夜专注时间"
                )
            ],
            break_slots=[],
            max_daily_hours=7.0
        ))
    
    return UserPreferencesV2(
        user_id=user_id,
        daily_preferences=daily_preferences,
        default_task_duration=1.5,
        auto_schedule_enabled=True
    )

def create_part_time_worker_preferences(user_id: int) -> UserPreferencesV2:
    """创建兼职工作者的偏好设置"""
    
    daily_preferences = []
    
    # 周一、三、五：工作日
    work_days = [1, 3, 5]
    for day in work_days:
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=True,
            work_slots=[
                WorkTimeSlot(
                    start_time=time(9, 0),
                    end_time=time(13, 0),
                    description="上午工作时间"
                )
            ],
            break_slots=[
                BreakTimeSlot(
                    start_time=time(11, 0),
                    end_time=time(11, 15),
                    break_type="coffee",
                    is_flexible=True
                )
            ],
            max_daily_hours=4.0
        ))
    
    # 其他天：非工作日
    non_work_days = [2, 4, 6, 7]
    for day in non_work_days:
        daily_preferences.append(DayPreferences(
            day_of_week=day,
            is_workday=False,
            work_slots=[],
            break_slots=[],
            max_daily_hours=0.0
        ))
    
    return UserPreferencesV2(
        user_id=user_id,
        daily_preferences=daily_preferences,
        default_task_duration=0.5,
        auto_schedule_enabled=True
    )

# 使用示例
if __name__ == "__main__":
    # 创建不同类型用户的偏好设置
    office_worker = create_office_worker_preferences(1)
    freelancer = create_freelancer_preferences(2)
    student = create_student_preferences(3)
    night_owl = create_night_owl_preferences(4)
    part_timer = create_part_time_worker_preferences(5)
    
    # 测试功能
    print("办公室工作者周一工作小时数:", office_worker.get_work_hours_for_day(1))
    print("自由职业者周六是否在下午3点可用:", freelancer.is_available_at_time(6, time(15, 0)))
    print("学生的总周工作小时数:", student.get_total_weekly_hours())
    print("夜猫子的工作日数量:", night_owl.get_workdays_count())
    print("兼职工作者的默认任务时长:", part_timer.default_task_duration, "小时")