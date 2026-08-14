defmodule ApiWeb.MessageBroadcast do
  @moduledoc """
  Fan-out of a persisted message to the topics its recipients listen on.

  The channel excludes its own sender from `message:new`, since it answers that
  sender with a reply. The upload endpoint has no socket to exclude and
  publishes to the whole topic, leaving the sender's copy to be discarded by
  message id.
  """

  alias Api.Conversations
  alias Api.Messages.Message
  alias ApiWeb.Conversations.ConversationJSON
  alias ApiWeb.Conversations.MessageJSON
  alias ApiWeb.Endpoint

  @doc """
  Publishes `message:new` on the conversation topic and notifies participants.
  """
  @spec publish(Message.t()) :: :ok
  def publish(%Message{} = message) do
    Endpoint.broadcast(
      "conversation:#{message.conversation_id}",
      "message:new",
      MessageJSON.data(message)
    )

    notify_participants(message)
  end

  @doc """
  Pushes `conversation:updated` to every participant's personal topic.
  """
  @spec notify_participants(Message.t()) :: :ok
  def notify_participants(%Message{} = message) do
    for recipient_id <- Conversations.participant_ids(message.conversation_id) do
      Endpoint.broadcast(
        "user:#{recipient_id}",
        "conversation:updated",
        ConversationJSON.updated(%{message: message, recipient_id: recipient_id})
      )
    end

    :ok
  end
end
