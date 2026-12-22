import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT, Var, plural, part } from "gt-react";
import { LayoutGridIcon, Trash2Icon } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "~/lib/utils";
import type { ProjectStatus, Space, SpaceSection } from "./model";
import { formChanges, parseLinks, projectForm, type ProjectForm } from "./projects.logic";
import {
  firstEmoji,
  IMPORTANCE_LEVELS,
  importanceLevel,
  parseFolders,
  SPACE_EMOJI_PRESETS,
  spaceLeads,
  type ImportanceLevel,
} from "./spaces.logic";
import { ThreadPicker } from "./ThreadPicker";
import { useSpaceOperations } from "./useSpaceOperations";
import type { SpacesWorld } from "./world";

function ImportanceLabel({ level }: { level: ImportanceLevel }) {
  const gt = useGT();
  switch (level) {
    case 1:
      return <>{gt({ context: "how important a project is" })`Top`}</>;
    case 0.75:
      return <>{gt({ context: "how important a project is" })`High`}</>;
    case 0.5:
      return <>{gt({ context: "how important a project is" })`Normal`}</>;
    case 0.25:
      return <>{gt({ context: "how important a project is" })`Low`}</>;
  }
}

function ImportanceSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ImportanceLevel;
  onChange: (level: ImportanceLevel) => void;
}) {
  const gt = useGT();
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => {
        const level = IMPORTANCE_LEVELS.find((candidate) => String(candidate) === next);
        if (level !== undefined) onChange(level);
      }}
    >
      <SelectTrigger id={id} aria-label={gt`Importance`} className="w-40">
        <SelectValue>
          <ImportanceLabel level={value} />
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {IMPORTANCE_LEVELS.map((level) => (
          <SelectItem key={level} value={String(level)}>
            <ImportanceLabel level={level} />
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  /** The control's id, so clicking the label focuses it. */
  htmlFor: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** The emoji field's text and the emoji it holds (null when empty or not an emoji). */
interface EmojiDraft {
  readonly text: string;
  readonly emoji: string | null;
}

function emojiDraft(text: string): EmojiDraft {
  return { text, emoji: firstEmoji(text) };
}

/** One emoji for the Space: typed, pasted, or picked from the presets. */
function EmojiField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: EmojiDraft;
  onChange: (value: EmojiDraft) => void;
}) {
  const gt = useGT();
  const invalid = value.text.trim() !== "" && value.emoji === null;
  return (
    <Field
      label={gt`Emoji`}
      htmlFor={id}
      hint={
        invalid ? (
          <span className="text-destructive-foreground">
            <T>Use one emoji, or leave it empty.</T>
          </span>
        ) : (
          <T>Shown before the name in the sidebar, on cards and on the overview.</T>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          id={id}
          aria-label={gt`Project emoji`}
          aria-invalid={invalid || undefined}
          className="w-14 text-center"
          maxLength={16}
          placeholder="💾"
          value={value.text}
          onChange={(event) => onChange(emojiDraft(event.target.value))}
        />
        <div role="group" aria-label={gt`Suggested emoji`} className="flex flex-wrap gap-0.5">
          {SPACE_EMOJI_PRESETS.map((preset) => {
            const picked = value.emoji === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-label={gt`Use ${{ emoji: preset }}`}
                aria-pressed={picked}
                onClick={() => onChange(emojiDraft(picked ? "" : preset))}
                className={cn(
                  "inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-base outline-none",
                  "transition-[background-color,transform] duration-150 ease-out active:scale-97",
                  "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  picked && "bg-accent ring-1 ring-border ring-inset",
                )}
              >
                <span aria-hidden>{preset}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Field>
  );
}

/** Work or Personal: where the Space sits in the sidebar and on the Spaces page. */
function SectionField({
  value,
  onChange,
}: {
  value: SpaceSection;
  onChange: (value: SpaceSection) => void;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm font-medium text-foreground">
        <T>Section</T>
      </span>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={(next) => {
          if (next === "work" || next === "personal") onChange(next);
        }}
        className="flex-row"
      >
        <Label className="cursor-pointer">
          <Radio value="work" />
          {gt({ context: "a project's section" })`Work`}
        </Label>
        <Label className="cursor-pointer">
          <Radio value="personal" />
          {gt({ context: "a project's section" })`Personal`}
        </Label>
      </RadioGroup>
    </div>
  );
}

function StatusLabel({ status }: { status: ProjectStatus }) {
  const gt = useGT();
  switch (status) {
    case "active":
      return <>{gt({ context: "a project's status" })`Active`}</>;
    case "ongoing":
      return <>{gt({ context: "a project's status" })`Keeps coming`}</>;
    case "paused":
      return <>{gt({ context: "a project's status" })`Paused`}</>;
    case "done":
      return <>{gt({ context: "a project's status" })`Done`}</>;
    case "suggested":
      return <>{gt({ context: "a project's status" })`Not confirmed`}</>;
    case "dropped":
      return <>{gt({ context: "a project's status" })`Not mine`}</>;
  }
}

/** What the user can pick; the other two come from their answer to a suggestion. */
const PICKED_STATUSES: ReadonlyArray<ProjectStatus> = ["active", "ongoing", "paused", "done"];

/** The user's part, the next step and the links. What they write here agents leave alone. */
function ProjectFields({
  form,
  onChange,
  was,
  atStep,
}: {
  form: ProjectForm;
  onChange: (form: ProjectForm) => void;
  was: ProjectStatus;
  atStep: boolean;
}) {
  const gt = useGT();
  const id = useId();
  const { unread } = parseLinks(form.links);
  const set = (key: keyof ProjectForm) => (event: { target: { value: string } }) =>
    onChange({ ...form, [key]: event.target.value });
  const statuses = PICKED_STATUSES.includes(was) ? PICKED_STATUSES : [was, ...PICKED_STATUSES];
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <T>What you write here stays. Leave a field empty and agents fill it in.</T>
      </p>
      <Field label={gt`Next step`} htmlFor={`${id}-step`}>
        <Input
          id={`${id}-step`}
          autoFocus={atStep}
          maxLength={300}
          value={form.next_step}
          onChange={set("next_step")}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={gt`Who has it`} htmlFor={`${id}-who`}>
          <Input
            id={`${id}-who`}
            maxLength={80}
            placeholder={gt`You`}
            value={form.next_who}
            onChange={set("next_who")}
          />
        </Field>
        <Field label={gt`Date`} htmlFor={`${id}-due`}>
          <Input id={`${id}-due`} type="date" value={form.due} onChange={set("due")} />
        </Field>
        <Field label={gt`What's due`} htmlFor={`${id}-due-what`}>
          <Input
            id={`${id}-due-what`}
            maxLength={200}
            value={form.due_what}
            onChange={set("due_what")}
          />
        </Field>
      </div>
      <Field label={gt`Goal`} htmlFor={`${id}-goal`}>
        <Input id={`${id}-goal`} maxLength={300} value={form.goal} onChange={set("goal")} />
      </Field>
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-role`} className="text-sm font-medium text-foreground">
          <T>Your part</T>
        </span>
        <RadioGroup
          aria-labelledby={`${id}-role`}
          value={form.role}
          onValueChange={(next) => {
            if (next === "lead") onChange({ ...form, role: next, led_by: "" });
            else if (next === "helping") onChange({ ...form, role: next });
          }}
          className="flex-row"
        >
          <Label className="cursor-pointer">
            <Radio value="lead" />
            <T>I lead it</T>
          </Label>
          <Label className="cursor-pointer">
            <Radio value="helping" />
            <T>I'm helping</T>
          </Label>
        </RadioGroup>
      </div>
      {form.role === "helping" ? (
        <Field label={gt`Who leads it`} htmlFor={`${id}-led-by`}>
          <Input id={`${id}-led-by`} maxLength={80} value={form.led_by} onChange={set("led_by")} />
        </Field>
      ) : null}
      <Field label={gt`Status`} htmlFor={`${id}-status`}>
        <Select
          value={form.status}
          onValueChange={(next) => {
            const status = statuses.find((candidate) => candidate === next);
            if (status !== undefined) onChange({ ...form, status });
          }}
        >
          <SelectTrigger id={`${id}-status`} aria-label={gt`Status`} className="w-40">
            <SelectValue>
              <StatusLabel status={form.status} />
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {statuses.map((status) => (
              <SelectItem key={status} value={status}>
                <StatusLabel status={status} />
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </Field>
      <Field
        label={gt`Links`}
        htmlFor={`${id}-links`}
        hint={
          unread === null ? (
            <T>One per line, with a name before it if you like. Agents look here for news.</T>
          ) : (
            <span className="text-destructive-foreground">
              {gt`This line has no https link: ${{ line: unread }}`}
            </span>
          )
        }
      >
        <Textarea
          id={`${id}-links`}
          rows={4}
          aria-invalid={unread === null ? undefined : true}
          placeholder={gt`Plan https://…`}
          value={form.links}
          onChange={set("links")}
        />
      </Field>
    </>
  );
}

function SpaceFields({
  details,
  autoFocusName = true,
  name,
  setName,
  emoji,
  setEmoji,
  section,
  setSection,
  folders,
  setFolders,
  importance,
  setImportance,
}: {
  /** What only a project that exists has, right after its name. */
  details?: ReactNode;
  autoFocusName?: boolean;
  name: string;
  setName: (value: string) => void;
  emoji: EmojiDraft;
  setEmoji: (value: EmojiDraft) => void;
  section: SpaceSection;
  setSection: (value: SpaceSection) => void;
  folders: string;
  setFolders: (value: string) => void;
  importance: ImportanceLevel;
  setImportance: (value: ImportanceLevel) => void;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <>
      <Field label={gt`Name`} htmlFor={`${id}-name`}>
        <Input
          id={`${id}-name`}
          aria-label={gt`Project name`}
          autoFocus={autoFocusName}
          maxLength={200}
          placeholder={gt`Atlas`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      {details}
      <EmojiField id={`${id}-emoji`} value={emoji} onChange={setEmoji} />
      <SectionField value={section} onChange={setSection} />
      <Field
        label={gt`Folders`}
        htmlFor={`${id}-folders`}
        hint={<T>One absolute path per line. The Files tab lists them.</T>}
      >
        <Textarea
          id={`${id}-folders`}
          aria-label={gt`Folders`}
          rows={3}
          placeholder="/projects/atlas"
          value={folders}
          onChange={(event) => setFolders(event.target.value)}
        />
      </Field>
      <Field
        label={gt`Importance`}
        htmlFor={`${id}-importance`}
        hint={<T>Ranks the project's decisions and its place in the sidebar.</T>}
      >
        <ImportanceSelect id={`${id}-importance`} value={importance} onChange={setImportance} />
      </Field>
    </>
  );
}

/** Name, emoji, section, optional lead, folders and importance; creates the Space and its group. */
export function NewSpaceDialog({
  world,
  open,
  onOpenChange,
}: {
  world: SpacesWorld;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const leadInputId = useId();
  const operations = useSpaceOperations(world);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState<EmojiDraft>(() => emojiDraft(""));
  const [section, setSection] = useState<SpaceSection>("work");
  const [lead, setLead] = useState<EnvironmentThreadShell | null>(null);
  const [folders, setFolders] = useState("");
  const [importance, setImportance] = useState<ImportanceLevel>(0.5);
  const [busy, setBusy] = useState(false);
  const emojiInvalid = emoji.text.trim() !== "" && emoji.emoji === null;
  const reset = () => {
    setName("");
    setEmoji(emojiDraft(""));
    setSection("work");
    setLead(null);
    setFolders("");
    setImportance(0.5);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || name.trim() === "" || emojiInvalid) return;
    setBusy(true);
    const space = await operations.create({
      name,
      emoji: emoji.emoji,
      section,
      lead,
      folders: parseFolders(folders),
      importance,
    });
    setBusy(false);
    if (space === null) return;
    reset();
    onOpenChange(false);
    world.openSpace(space.id);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <LayoutGridIcon aria-hidden className="size-4" />
                <T>New project</T>
              </span>
            </DialogTitle>
            <DialogDescription>
              <T>A project keeps the chats, links and next step for one piece of work.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <SpaceFields
                name={name}
                setName={setName}
                emoji={emoji}
                setEmoji={setEmoji}
                section={section}
                setSection={setSection}
                folders={folders}
                setFolders={setFolders}
                importance={importance}
                setImportance={setImportance}
              />
              <Field
                label={gt`Lead thread`}
                htmlFor={leadInputId}
                hint={
                  lead ? (
                    <T>
                      Lead:{" "}
                      <span className="text-foreground">
                        <Var>{lead.title}</Var>
                      </span>
                    </T>
                  ) : (
                    <T>Optional. You can set one later from the overview.</T>
                  )
                }
              >
                <ThreadPicker
                  inputId={leadInputId}
                  label={gt`Lead thread`}
                  threads={world.threads}
                  leads={spaceLeads(world.spaces)}
                  multiple={false}
                  selected={new Set(lead ? [lead.id] : [])}
                  onToggle={(thread) =>
                    setLead((current) => (current?.id === thread.id ? null : thread))
                  }
                />
              </Field>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || name.trim() === "" || emojiInvalid}>
              <T>Create project</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Everything about a project; a new name also renames the T3 group. */
export function EditSpaceDialog({
  world,
  space,
  atStep = false,
  open,
  onOpenChange,
}: {
  world: SpacesWorld;
  space: Space;
  /** Opens with the next step ready to type in. */
  atStep?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const operations = useSpaceOperations(world);
  const initialImportance = importanceLevel(space.importance);
  const initialSection: SpaceSection = space.section ?? "work";
  const [name, setName] = useState(space.name);
  const [emoji, setEmoji] = useState<EmojiDraft>(() => emojiDraft(space.emoji ?? ""));
  const [section, setSection] = useState<SpaceSection>(initialSection);
  const [folders, setFolders] = useState(space.folders.join("\n"));
  const [importance, setImportance] = useState<ImportanceLevel>(initialImportance);
  const [form, setForm] = useState(() => projectForm(space));
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const invalid =
    name.trim() === "" ||
    (emoji.text.trim() !== "" && emoji.emoji === null) ||
    parseLinks(form.links).unread !== null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || invalid) return;
    setBusy(true);
    const saved = await operations.edit(space, {
      name,
      folders: parseFolders(folders),
      // A stored value between levels is kept unless the level is changed here.
      ...(importance === initialImportance ? {} : { importance }),
      ...(emoji.emoji === space.emoji ? {} : { emoji: emoji.emoji }),
      ...(section === initialSection ? {} : { section }),
      details: formChanges(space, form),
    });
    setBusy(false);
    if (saved) onOpenChange(false);
  };
  const remove = async () => {
    setBusy(true);
    const deleted = await operations.delete(space);
    setBusy(false);
    if (!deleted) return;
    onOpenChange(false);
    world.openHome();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              <T>Edit project</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <SpaceFields
                autoFocusName={!atStep}
                details={
                  <ProjectFields
                    form={form}
                    onChange={setForm}
                    was={space.status}
                    atStep={atStep}
                  />
                }
                name={name}
                setName={setName}
                emoji={emoji}
                setEmoji={setEmoji}
                section={section}
                setSection={setSection}
                folders={folders}
                setFolders={setFolders}
                importance={importance}
                setImportance={setImportance}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            {confirmingDelete ? (
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                className="sm:me-auto"
                onClick={() => void remove()}
              >
                <Trash2Icon aria-hidden />
                <T>Delete. Threads keep their group.</T>
              </Button>
            ) : (
              <Button
                type="button"
                variant="destructive-outline"
                disabled={busy}
                className="sm:me-auto"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2Icon aria-hidden />
                <T>Delete project</T>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || invalid}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Picks existing threads to join the Space's group. */
export function AddThreadsDialog({
  world,
  space,
  memberIds,
  open,
  onOpenChange,
}: {
  world: SpacesWorld;
  space: Space;
  memberIds: ReadonlySet<string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const operations = useSpaceOperations(world);
  const [picked, setPicked] = useState<ReadonlyArray<EnvironmentThreadShell>>([]);
  const [busy, setBusy] = useState(false);
  const close = (next: boolean) => {
    if (busy) return;
    if (!next) setPicked([]);
    onOpenChange(next);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || picked.length === 0) return;
    setBusy(true);
    const added = await operations.addThreads(space, picked);
    setBusy(false);
    if (!added) return;
    setPicked([]);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogPopup className="sm:max-w-lg">
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{gt`Add threads to ${{ name: space.name }}`}</DialogTitle>
            <DialogDescription>
              <T>
                A thread can be in one project at a time. Picking one from another project moves it.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <ThreadPicker
              label={gt`Threads to add`}
              threads={world.threads}
              leads={spaceLeads(world.spaces, space.id)}
              exclude={memberIds}
              multiple
              selected={new Set(picked.map((thread) => thread.id))}
              onToggle={(thread) =>
                setPicked((current) =>
                  current.some((entry) => entry.id === thread.id)
                    ? current.filter((entry) => entry.id !== thread.id)
                    : [...current, thread],
                )
              }
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || picked.length === 0}>
              {gt`${plural(
                // Zero picked still reads "Add thread" on the disabled button.
                { count: Math.max(picked.length, 1) },
                {
                  one: part`Add thread`,
                  other: part`Add ${{ picked: picked.length }} threads`,
                },
              )}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
