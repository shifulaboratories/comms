import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from 'n8n-workflow';

export class CommsApi implements ICredentialType {
  name = 'commsApi';

  displayName = 'Comms API';

  icon = 'file:comms.svg' as const;

  documentationUrl = 'https://github.com/shifulaboratories/comms/blob/main/docs/automation.md';

  properties: INodeProperties[] = [
    {
      displayName: 'Comms Address',
      name: 'baseUrl',
      type: 'string',
      default: '',
      placeholder: 'https://comms.yourshop.com',
      description: 'The address you open Comms at',
      required: true,
    },
    {
      displayName: 'API Token',
      name: 'apiToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description:
        "Settings → API & MCP → Personal tokens. Use an admin's token for the trigger; actions that text customers need Full access.",
      required: true,
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: { Authorization: '=Bearer {{$credentials.apiToken}}' },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}/api/v1',
      url: '/me',
    },
  };
}
