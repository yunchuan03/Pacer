import argparse
import json
from pathlib import Path

from app.db.session import SessionLocal
from app.services.device_workspace import read_device_records


def main() -> None:
    parser = argparse.ArgumentParser(description="导出已保存的工作区记录，以便在空白手机工作区导入")
    parser.add_argument("output", type=Path)
    parser.add_argument("--user-id", type=int, default=1)
    args = parser.parse_args()
    with SessionLocal() as db:
        records = {
            table: [row["value"] for row in rows]
            for table, rows in read_device_records(db, args.user_id).items()
        }
    with args.output.open("x", encoding="utf-8") as output:
        json.dump({"format": "pathwise-saved-workspace-v1", "records": records}, output, ensure_ascii=False)
    print("工作区文件已生成。")


if __name__ == "__main__":
    main()
