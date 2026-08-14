defmodule ApiWeb.Conversations.MessageUploadTest do
  @moduledoc """
  The image upload endpoint, driven through real multipart bodies.

  Encoding the body by hand rather than passing already-parsed params keeps the
  endpoint's parser configuration under test: a JSON-only pipeline answers 415
  here and nothing further along the path runs.
  """

  use ApiWeb.ConnCase, async: true

  alias Api.Accounts.Guardian
  alias ApiWeb.Endpoint

  # A 1x1 PNG, small enough to keep the fixtures inline.
  @png Base.decode64!(
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
       )

  setup do
    ana = insert(:user, name: "Ana Beatriz")
    carlos = insert(:user, name: "Carlos Eduardo")
    outsider = insert(:user, name: "João Pedro")
    thread = private_conversation(ana, carlos)

    {:ok, ana: ana, carlos: carlos, outsider: outsider, thread: thread}
  end

  describe "POST /api/conversations/:id/messages/upload" do
    test "stores an image with its caption", %{ana: ana, thread: thread} do
      response =
        ana
        |> upload(thread.id, [{"body", "olha isso"}, image_part()])
        |> json_response(201)

      assert %{"message" => message} = response
      assert message["body"] == "olha isso"
      assert message["image_id"]
      assert message["sender"]["id"] == ana.id
    end

    test "accepts an image with no caption at all", %{ana: ana, thread: thread} do
      message =
        ana
        |> upload(thread.id, [image_part()])
        |> json_response(201)
        |> Map.fetch!("message")

      assert message["body"] == nil
      assert message["image_id"]
    end

    test "the uploaded message is returned by the history endpoint", %{
      ana: ana,
      carlos: carlos,
      thread: thread
    } do
      uploaded =
        ana
        |> upload(thread.id, [{"body", "olha isso"}, image_part()])
        |> json_response(201)
        |> Map.fetch!("message")

      history =
        carlos
        |> sign_in()
        |> get(~p"/api/conversations/#{thread.id}/messages")
        |> json_response(200)

      assert [persisted] = history["messages"]
      assert persisted["id"] == uploaded["id"]
      assert persisted["image_id"] == uploaded["image_id"]
    end

    test "an uncaptioned image is listed in the inbox without a preview", %{
      ana: ana,
      carlos: carlos,
      thread: thread
    } do
      uploaded =
        ana
        |> upload(thread.id, [image_part()])
        |> json_response(201)
        |> Map.fetch!("message")

      inbox =
        carlos
        |> sign_in()
        |> get(~p"/api/conversations")
        |> json_response(200)

      assert [entry] = inbox["conversations"]
      assert entry["last_message"]["body"] == nil
      assert entry["last_message"]["image_id"] == uploaded["image_id"]
    end

    test "every participant is told the conversation moved", %{
      ana: ana,
      carlos: carlos,
      thread: thread
    } do
      Endpoint.subscribe("conversation:#{thread.id}")
      Endpoint.subscribe("user:#{carlos.id}")

      upload(ana, thread.id, [{"body", "olha isso"}, image_part()])

      assert_receive %Phoenix.Socket.Broadcast{event: "message:new", payload: broadcast}
      assert broadcast.image_id
      assert broadcast.body == "olha isso"

      assert_receive %Phoenix.Socket.Broadcast{event: "conversation:updated", payload: update}
      assert update.conversation_id == thread.id
      assert update.last_message.image_id == broadcast.image_id
      assert update.unread
    end

    test "refuses a file that is not one of the accepted image formats", %{
      ana: ana,
      thread: thread
    } do
      response =
        ana
        |> upload(thread.id, [{"image", {:file, "contrato.pdf", "application/pdf", "%PDF-1.4"}}])
        |> json_response(400)

      assert response["errors"]["code"] == "invalid_format"
    end

    test "refuses a request carrying neither a body nor an image", %{ana: ana, thread: thread} do
      response =
        ana
        |> upload(thread.id, [{"body", "   "}])
        |> json_response(422)

      assert response["errors"]["fields"]["body"]
    end

    test "persists nothing for a caller who is not in the conversation", %{
      outsider: outsider,
      thread: thread
    } do
      assert outsider
             |> upload(thread.id, [{"body", "olha isso"}, image_part()])
             |> json_response(404)
    end
  end

  describe "GET /api/uploads/:image_id" do
    setup %{ana: ana, thread: thread} do
      message =
        ana
        |> upload(thread.id, [image_part()])
        |> json_response(201)
        |> Map.fetch!("message")

      {:ok, image_id: message["image_id"]}
    end

    test "serves the stored bytes to a participant", %{carlos: carlos, image_id: image_id} do
      conn =
        carlos
        |> sign_in()
        |> get(~p"/api/uploads/#{image_id}")

      assert conn.status == 200
      assert response_content_type(conn, :png)
      assert response(conn, 200) == @png
      assert get_resp_header(conn, "cache-control") == ["public, max-age=31536000, immutable"]
    end

    test "refuses the image to someone outside the conversation", %{
      outsider: outsider,
      image_id: image_id
    } do
      assert outsider
             |> sign_in()
             |> get(~p"/api/uploads/#{image_id}")
             |> json_response(403)
    end

    test "answers 404 for an image that does not exist", %{ana: ana} do
      assert ana
             |> sign_in()
             |> get(~p"/api/uploads/#{Ecto.UUID.generate()}")
             |> json_response(404)
    end
  end

  defp sign_in(user) do
    {:ok, token, _expires_at} = Guardian.issue_token(user)

    json_conn() |> put_req_header("authorization", "Bearer #{token}")
  end

  defp image_part, do: {"image", {:file, "foto.png", "image/png", @png}}

  defp upload(user, conversation_id, parts) do
    boundary = "granter#{System.unique_integer([:positive])}"

    user
    |> sign_in()
    |> put_req_header("content-type", "multipart/form-data; boundary=#{boundary}")
    |> post(~p"/api/conversations/#{conversation_id}/messages/upload", encode(parts, boundary))
  end

  defp encode(parts, boundary) do
    Enum.map_join(parts, "", &part(&1, boundary)) <> "--#{boundary}--\r\n"
  end

  defp part({name, {:file, filename, content_type, content}}, boundary) do
    "--#{boundary}\r\n" <>
      ~s(Content-Disposition: form-data; name="#{name}"; filename="#{filename}"\r\n) <>
      "Content-Type: #{content_type}\r\n\r\n#{content}\r\n"
  end

  defp part({name, value}, boundary) do
    "--#{boundary}\r\n" <>
      ~s(Content-Disposition: form-data; name="#{name}"\r\n\r\n#{value}\r\n)
  end
end
