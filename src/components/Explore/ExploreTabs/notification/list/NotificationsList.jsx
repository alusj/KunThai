import NotificationItem from "../components/NotificationItem";
import { groupNotices } from "../../../../../Backend/services/explore/reactionNotices";

function getActorIdentity(item = {}) {
  const type = item.actor_type === "space" || item.actor_space_id ? "space" : "profile";
  const id = type === "space" ? item.actor_space_id || item.actor_id : item.actor_user_id || item.actor_id;
  return {
    id: id || "",
    key: id ? `${type}:${id}` : "",
  };
}

export default function NotificationsList({ data, followedUsers, onFollowBack, onOpen }) {
  const groupedData = groupNotices(data, (item) => getActorIdentity(item).key);

  return (
    <div className="w-full space-y-3">
      {groupedData.map((item) => (
        <NotificationItem
          key={item.id}
          followed={(() => {
            const actor = getActorIdentity(item);
            return Boolean(actor.id && (followedUsers?.has(actor.key) || followedUsers?.has(actor.id)));
          })()}
          item={item}
          onFollowBack={onFollowBack}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
