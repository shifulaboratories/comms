'use strict';

const SEARCHES = [
  {
    key: 'find_contact',
    noun: 'Contact',
    display: { label: 'Find Contact', description: 'Find a contact by name, company, phone or email.' },
    operation: {
      inputFields: [{ key: 'query', label: 'Name, Company, Phone or Email', required: true }],
      perform: async (z, bundle) => {
        const res = await z.request({ url: '/contacts', params: { query: bundle.inputData.query, limit: 10 } });
        return res.data.contacts;
      },
      sample: { id: 'ctc_example', name: 'Jamie Rivera', company: 'Fern & Co.' },
    },
  },
  {
    key: 'find_conversation',
    noun: 'Conversation',
    display: { label: 'Find Conversation', description: 'Full-text search across conversations.' },
    operation: {
      inputFields: [
        { key: 'query', label: 'Search Words', required: true },
        {
          key: 'status',
          label: 'Status',
          required: false,
          choices: { active: 'Open or pending', all: 'Any', open: 'Open', pending: 'Pending', closed: 'Closed' },
        },
      ],
      perform: async (z, bundle) => {
        const params = { query: bundle.inputData.query, limit: 10 };
        if (bundle.inputData.status) params.status = bundle.inputData.status;
        const res = await z.request({ url: '/conversations/search', params });
        return res.data.results;
      },
      sample: { id: 'cnv_example', number: 1042, title: 'Jamie Rivera', status: 'open' },
    },
  },
];

module.exports = { SEARCHES };
