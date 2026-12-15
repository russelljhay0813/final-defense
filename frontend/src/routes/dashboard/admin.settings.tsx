import { createFileRoute } from "@tanstack/react-router";
import { Settings, Bell, Globe, Database, Mail, Save } from "lucide-react";
import { useEffect, useState } from "react";
import {
  fetchAcademicMetadata,
  type AcademicMetadata,
  fetchSettings,
  saveSettings,
} from "@/lib/api";
import { toast } from "sonner";

export const Route = createFileRoute("/dashboard/admin/settings")({
  component: AdminSettings,
});

function AdminSettings() {
  const [academicMetadata, setAcademicMetadata] = useState<AcademicMetadata | null>(null);
  const [settings, setSettings] = useState({
    schoolName: "Philtech Institute Of Arts And Technology",
    academicYear: "",
    semester: "",
    enrollmentOpen: true,
    emailNotifications: true,
    maintenanceMode: false,
    autoBackup: true,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const selectedAcademicYear = academicMetadata?.years.find(
    (year) => year.code === settings.academicYear,
  );
  const selectedSemesters =
    academicMetadata?.semesters.filter(
      (semester) => semester.academicYearId === selectedAcademicYear?.id,
    ) ?? [];

  useEffect(() => {
    Promise.all([fetchAcademicMetadata(), fetchSettings()])
      .then(([metadata, remoteSettings]) => {
        setAcademicMetadata(metadata);
        const latestYear = metadata.years[metadata.years.length - 1];
        const configuredYear = metadata.years.find(
          (year) => year.code === remoteSettings.academicYear,
        );
        const academicYear = configuredYear?.code ?? latestYear?.code ?? "";
        const year = metadata.years.find((entry) => entry.code === academicYear);
        const yearSemesters = metadata.semesters.filter(
          (semester) => semester.academicYearId === year?.id,
        );
        const selectedSemester =
          yearSemesters.find((semester) => semester.name === remoteSettings.semester) ??
          yearSemesters[0];
        setSettings((prev) => ({
          ...prev,
          ...remoteSettings,
          academicYear,
          semester: selectedSemester?.name ?? "",
        }));
      })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load academic settings.");
      })
      .finally(() => setLoading(false));
  }, []);

  const toggle = (key: keyof typeof settings) => {
    setSettings((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveSettings(settings);
      toast.success("Settings saved successfully");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save settings");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <p className="text-sm text-muted-foreground">Loading settings...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-bold text-foreground">Settings</h1>
          <p className="text-sm text-muted-foreground">System configuration and preferences</p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save Settings"}
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border bg-card p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-accent" />
            <h2 className="font-heading text-sm font-semibold text-card-foreground">General</h2>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Institution Name</label>
            <input
              value={settings.schoolName}
              onChange={(e) => setSettings((p) => ({ ...p, schoolName: e.target.value }))}
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Academic Year</label>
            <select
              value={settings.academicYear}
              onChange={(e) => {
                const year = academicMetadata?.years.find((entry) => entry.code === e.target.value);
                const firstSemester = academicMetadata?.semesters.find(
                  (semester) => semester.academicYearId === year?.id,
                );
                setSettings((p) => ({
                  ...p,
                  academicYear: e.target.value,
                  semester: firstSemester?.name ?? "",
                }));
              }}
              disabled={!academicMetadata?.years.length}
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {(academicMetadata?.years ?? []).map((year) => (
                <option key={year.id} value={year.code}>
                  {year.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Current Semester</label>
            <select
              value={settings.semester}
              onChange={(e) => setSettings((p) => ({ ...p, semester: e.target.value }))}
              disabled={!academicMetadata?.semesters.length}
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {selectedSemesters.map((semester) => (
                <option key={semester.id} value={semester.name}>
                  {semester.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-accent" />
            <h2 className="font-heading text-sm font-semibold text-card-foreground">
              System Toggles
            </h2>
          </div>
          {[
            {
              label: "Enrollment Open",
              key: "enrollmentOpen" as const,
              icon: Database,
              desc: "Allow new student enrollment",
            },
            {
              label: "Email Notifications",
              key: "emailNotifications" as const,
              icon: Mail,
              desc: "Send system email alerts",
            },
            {
              label: "Maintenance Mode",
              key: "maintenanceMode" as const,
              icon: Bell,
              desc: "Show maintenance banner to users",
            },
            {
              label: "Auto Backup",
              key: "autoBackup" as const,
              icon: Database,
              desc: "Daily automatic database backup",
            },
          ].map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <item.icon className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium text-foreground">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{item.desc}</p>
                </div>
              </div>
              <button
                onClick={() => toggle(item.key)}
                className={`relative h-6 w-11 rounded-full transition-colors ${settings[item.key] ? "bg-accent" : "bg-muted-foreground/30"}`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${settings[item.key] ? "left-6" : "left-0.5"}`}
                />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
