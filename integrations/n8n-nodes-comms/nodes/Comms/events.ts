/** Comms public events, as offered in the trigger. Keep in step with COMMS_EVENT_TYPES. */
export const COMMS_EVENTS = [
  { name: 'Message Received', value: 'message.received', description: 'A customer texted you' },
  { name: 'Message Sent', value: 'message.sent', description: 'A teammate, macro or the API sent a message' },
  { name: 'Message Failed', value: 'message.failed', description: "A message couldn't be delivered" },
  { name: 'Note Created', value: 'note.created', description: 'A teammate added an internal note' },
  { name: 'Conversation Created', value: 'conversation.created', description: 'A new conversation started' },
  { name: 'Conversation Updated', value: 'conversation.updated', description: 'Status, priority, assignee or tags changed' },
  { name: 'Conversation Closed', value: 'conversation.closed', description: 'A conversation was closed' },
  { name: 'Conversation Assigned', value: 'conversation.assigned', description: 'The assignee changed' },
  { name: 'Conversation Tagged', value: 'conversation.tagged', description: 'Tags were added' },
  { name: 'Contact Created', value: 'contact.created', description: 'Comms met a new person' },
  { name: 'Contact Updated', value: 'contact.updated', description: "A teammate edited a contact's details" },
];
