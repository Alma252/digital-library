from .models import ActivityLog


def log_action(actor, action, target_type="", target_id="", success=True, note=""):
    """سابقه عملیات حساس. هرگز رمز، توکن یا متن فایل محرمانه را در note نگذارید."""
    return ActivityLog.objects.create(
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        action=action,
        target_type=target_type,
        target_id=str(target_id),
        result=ActivityLog.Result.SUCCESS if success else ActivityLog.Result.FAILURE,
        note=note[:500],
    )