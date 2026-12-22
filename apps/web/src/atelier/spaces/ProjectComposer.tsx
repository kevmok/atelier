import { T, useGT } from "gt-react";
import { ChevronDownIcon, MessageSquareIcon, MessageSquarePlusIcon } from "lucide-react";
import { useState, type Ref } from "react";

import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import type { LeadAttachment } from "./leadMessage";
import type { Space } from "./model";
import { SpaceComposer, type ComposerHandle } from "./SpaceComposer";
import type { SpaceChat } from "./spaces.logic";
import type { SpacesWorld } from "./world";

const NEW_CHAT = "new";
/** The most recent ones. Older chats are in the Chats tab. */
const LISTED_CHATS = 8;

/**
 * The message box under a project. A message starts a new chat, unless the user picks one that is
 * there already. Either way it opens, so they see where the message went.
 */
export function ProjectComposer({
  world,
  space,
  chats,
  ref,
}: {
  world: SpacesWorld;
  space: Space;
  chats: ReadonlyArray<SpaceChat>;
  ref?: Ref<ComposerHandle>;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState(NEW_CHAT);
  const threads = chats
    .map(({ thread }) => thread)
    .filter(world.canOperate)
    .slice(0, LISTED_CHATS);
  const chat = threads.find(({ id }) => id === picked) ?? null;
  const send = async (text: string, attachments: ReadonlyArray<LeadAttachment>) => {
    if (chat === null) return world.startChat(space, text, attachments);
    const result = await world.sendToThread(chat, text, attachments);
    if (result.ok) world.openThread(chat);
    return result;
  };
  const Icon = chat === null ? MessageSquarePlusIcon : MessageSquareIcon;
  return (
    <SpaceComposer
      ref={ref}
      label={gt`Message this project`}
      canSend
      onSend={send}
      placeholder={
        chat === null
          ? gt`Ask anything about ${{ name: space.name }}…`
          : gt`Message “${{ title: chat.title }}”…`
      }
      sentNote={<T>Sent.</T>}
      target={
        <Menu>
          <MenuTrigger
            render={<Button size="xs" variant="ghost-muted" className="min-w-0 max-w-72" />}
          >
            <Icon aria-hidden />
            <span className="truncate">{chat === null ? gt`New chat` : chat.title}</span>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start" side="top" className="max-w-80">
            <MenuRadioGroup value={chat?.id ?? NEW_CHAT} onValueChange={setPicked}>
              <MenuRadioItem value={NEW_CHAT} closeOnClick>
                <T>New chat</T>
              </MenuRadioItem>
              {threads.length === 0 ? null : (
                <MenuGroup>
                  <MenuSeparator />
                  <MenuGroupLabel>
                    <T>Or continue one</T>
                  </MenuGroupLabel>
                  {threads.map((thread) => (
                    <MenuRadioItem key={thread.id} value={thread.id} closeOnClick>
                      <span className="block truncate">{thread.title}</span>
                    </MenuRadioItem>
                  ))}
                </MenuGroup>
              )}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      }
    />
  );
}
